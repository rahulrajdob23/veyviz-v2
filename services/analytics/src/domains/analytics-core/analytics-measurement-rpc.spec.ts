import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { createServer } from 'node:net';
import { AnalyticsCoreController } from './analytics-core.controller';
import { AnalyticsDomainService } from '../analytics/analytics.service';
import { AnalyticsService } from '../../services/analytics.service';
import { MeasurementV2Service } from '../../services/measurement-v2.service';
import { transportFixture } from '../../measurement-stream/measurement-stream.fixture';
import { MEASUREMENT_PLAN_COMMANDS } from '@veyviz/contracts/dist/measurement-plan-control-v1';

// Real Nest TCP boundary and real replay comparison; only persistence is in-memory.
describe('measurement replay across the hybrid Nest TCP boundary', () => {
  it('dispatches strict commercial installs only after internal authentication', async () => {
    const socket = createServer();
    await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = (socket.address() as { port: number }).port;
    await new Promise<void>(resolve => socket.close(() => resolve()));
    const owner = {
      installMeasurementPlanControl: jest.fn(async (request: unknown) => ({ data: request })),
      installMeasurementWork: jest.fn(async (request: unknown) => ({ data: request })),
    };
    const module = await Test.createTestingModule({
      controllers: [AnalyticsCoreController],
      providers: [{ provide: AnalyticsDomainService, useValue: {} }, { provide: MeasurementV2Service, useValue: owner }],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    app.connectMicroservice({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const prior = process.env.INTERNAL_SERVICE_TOKEN, priorFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'commercial-wire-test'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const plan = { version: 1, authorityEventId: 'plan-event', payloadHash: 'a'.repeat(64), expectedGeneration: 0,
      fence: { tenantId: 'tenant-a', planGeneration: 1, state: 'enabled', sourceOperationId: 'plan-operation', actorId: 'admin',
        decision: { version: 1, tenantId: 'tenant-a', status: 'eligible', reason: 'plan_includes_ai', planId: 'premium',
          planRevision: 1, entitlementRevision: 1 } } };
    const { fence } = transportFixture('camera-a');
    const work = { version: 2, authorityEventId: 'work-event', payloadHash: 'b'.repeat(64), expectedGeneration: 0, fence,
      commercialAuthority: { version: 1, planGeneration: 1, authorityEventId: plan.authorityEventId, payloadHash: plan.payloadHash } };
    const send = (command: string, body: unknown) => firstValueFrom(client.send({ cmd: command }, body).pipe(timeout(5000)));
    try {
      await app.startAllMicroservices();
      for (const [command, request, handler] of [
        [MEASUREMENT_PLAN_COMMANDS.install, plan, owner.installMeasurementPlanControl],
        [MEASUREMENT_PLAN_COMMANDS.installWork, work, owner.installMeasurementWork],
      ] as const) {
        for (const invalid of [request, { ...request, internalToken: 'wrong' },
          { ...request, internalToken: 'commercial-wire-test', forgedAuthority: true },
          { ...request, internalToken: 'commercial-wire-test', payloadHash: 'invalid' }]) {
          await expect(send(command, invalid)).rejects.toBeDefined();
          expect(handler).not.toHaveBeenCalled();
        }
        await expect(send(command, { ...request, internalToken: 'commercial-wire-test' })).resolves.toEqual({ data: request });
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith(request);
      }
    } finally {
      client.close(); await app.close();
      if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior;
      if (priorFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = priorFile;
    }
  });

  it('preserves the original observation and returns 409 for a changed retry', async () => {
    const socket = createServer();
    await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
    const port = (socket.address() as { port: number }).port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    let original: Record<string, any> | undefined;
    const runtime = Object.assign(Object.create(AnalyticsService.prototype), {
      cameraModel: { findOne: () => ({ lean: async () => ({ id: 'camera-a', agentId: 'agent-a' }) }) },
      eventModel: {
        updateOne: async (_query: unknown, update: any) => {
          if (original) return { matchedCount: 1, upsertedCount: 0 };
          original = { ...update.$setOnInsert };
          return { matchedCount: 0, upsertedCount: 1 };
        },
        findOne: () => ({ lean: async () => original }),
      },
      perimeterModel: { findOneAndUpdate: async () => undefined },
    });
    const domain = Object.assign(Object.create(AnalyticsDomainService.prototype), { analyticsRuntime: runtime });
    const module = await Test.createTestingModule({
      controllers: [AnalyticsCoreController],
      providers: [{ provide: AnalyticsDomainService, useValue: domain }],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    app.connectMicroservice({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const prior = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'tcp-contract-test';
    const body = {
      tenantId: 'tenant-a', siteId: 'site-a', agentId: 'agent-a', registryId: 'camera-a', cameraId: 'device-a',
      calibrationVersion: 4, topologyCursor: 'cursor-4', geometryId: 'geometry-a', ruleId: 'rule-a',
      criteriaRevisionId: 'criteria-1', criteriaHash: 'sha256:' + 'a'.repeat(64), eventId: 'reading-a',
      occurredAt: '2026-09-21T11:00:00.000Z', sourceStreamName: 'ai:count', sourceMessageId: 'message-a',
      kind: 'count_data', intent: 'count_zone', occupancy: 2, subjectCount: 2, objectClass: 'person',
    };
    const send = (value: typeof body) => firstValueFrom(client.send({ cmd: 'analytics.ai_rule_measurements.ingest' }, {
      tenantId: 'tenant-a', internalToken: 'tcp-contract-test', body: value,
      criteria: { enabled: false, contributesToAnalytics: false, contributesToOccupancy: false },
    }).pipe(timeout(5000)));
    try {
      await app.startAllMicroservices();
      await expect(send(body)).resolves.toMatchObject({ data: { persisted: true } });
      const saved = JSON.stringify(original);
      await expect(send(body)).resolves.toMatchObject({ data: { persisted: false } });
      await expect(send({ ...body, occupancy: 3, subjectCount: 3 })).rejects.toMatchObject({
        status: 409, statusCode: 409, message: 'AI measurement replay conflicts with the original observation',
      });
      expect(JSON.stringify(original)).toBe(saved);
    } finally {
      client.close();
      await app.close();
      if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = prior;
    }
  });
});
