import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { LprAuthorityService } from './lpr-authority.service';
import { LprOutboxService } from './lpr-outbox.service';
import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';
import { LprWriteController } from './lpr-write.controller';

describe('LprWriteController RPC error contract', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterAll(() => {
    if (originalInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  it('preserves typed decision and policy failures without masking internal errors', async () => {
    const outbox = {
      append: jest.fn().mockResolvedValue({ eventId: 'event-1', status: 'pending' }),
    };
    const authority = {
      recordVisitDecision: jest.fn(),
      upsertVehiclePolicy: jest.fn(),
      deleteVehiclePolicy: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [LprWriteController],
      providers: [
        { provide: LprOutboxService, useValue: outbox },
        { provide: LprRecognitionMaterializer, useValue: {} },
        { provide: LprAuthorityService, useValue: authority },
      ],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    const port = 37102;
    app.connectMicroservice({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port },
    });
    const client = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: { host: '127.0.0.1', port },
    });
    const send = (cmd: string, payload: Record<string, unknown>) =>
      firstValueFrom(client.send({ cmd }, payload).pipe(timeout(2000)));
    const common = { tenantId: 'tenant-a', internalToken: 'test-internal-token' };

    try {
      await app.startAllMicroservices();

      authority.recordVisitDecision.mockRejectedValueOnce(
        new NotFoundException('LPR visit session "outside-scope-visit" not found'),
      );
      await expect(
        send('lpr.visit_sessions.decision', {
          ...common,
          visitId: 'outside-scope-visit',
          idempotencyKey: 'denied-decision-1',
          body: { decision: 'denied_entry' },
        }),
      ).rejects.toMatchObject({ status: 404, statusCode: 404 });

      authority.upsertVehiclePolicy.mockRejectedValueOnce(
        new ForbiddenException('policy scope denied'),
      );
      await expect(
        send('lpr.vehicle_policies.upsert', {
          ...common,
          policyId: 'outside-scope-policy',
        }),
      ).rejects.toMatchObject({ status: 403, statusCode: 403 });

      authority.deleteVehiclePolicy.mockRejectedValueOnce(
        new BadRequestException('policy delete rejected'),
      );
      await expect(
        send('lpr.vehicle_policies.delete', {
          ...common,
          policyId: 'outside-scope-policy',
        }),
      ).rejects.toMatchObject({ status: 400, statusCode: 400 });

      authority.recordVisitDecision.mockResolvedValueOnce({
        actionId: 'action-1',
        replayed: false,
        status: 'recorded',
      });
      await expect(
        send('lpr.visit_sessions.decision', {
          ...common,
          visitId: 'in-scope-visit',
          idempotencyKey: 'allowed-decision-1',
          body: { decision: 'denied_entry' },
        }),
      ).resolves.toMatchObject({ actionId: 'action-1', status: 'recorded' });

      authority.recordVisitDecision.mockRejectedValueOnce(
        new Error('private database failure'),
      );
      await expect(
        send('lpr.visit_sessions.decision', {
          ...common,
          visitId: 'in-scope-visit',
          idempotencyKey: 'internal-failure-1',
          body: { decision: 'denied_entry' },
        }),
      ).rejects.toEqual({ status: 'error', message: 'Internal server error' });
    } finally {
      await Promise.resolve(client.close());
      await app.close();
    }
  });
});
