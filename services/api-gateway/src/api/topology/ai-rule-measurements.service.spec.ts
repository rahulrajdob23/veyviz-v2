import {writeMeasurementWorkHeader} from '../../common/measurement-work-header';
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(),
  })),
}));
jest.mock('../../common/production-observability', () => ({
  recordQueueBreachIngestion: jest.fn(),
}));

import { NEVER, of, throwError } from 'rxjs';
import { ClientTCP, JsonSocket } from '@nestjs/microservices';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { recordQueueBreachIngestion } from '../../common/production-observability';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';
import type { CanonicalCameraMeasurementFrameV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import type { RequestUser } from '../../auth/types';
import { ExactCrossingObservationV1Schema } from '@veyviz/shared/dist/domain/exact-crossing-observation';

describe('AiRuleMeasurementsService gateway client', () => {
  it('refuses a mismatched measurement body tenant before any owner RPC or accepted telemetry', async () => {
    const topologySend = jest.fn();
    const analyticsSend = jest.fn();
    (createInternalTcpClient as jest.Mock).mockReturnValueOnce({ send: topologySend }).mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();
    await expect(service.ingest('tenant-a', { tenantId: 'tenant-b', eventId: 'evt-wrong-tenant' })).rejects.toMatchObject({ status: 403 });
    expect(topologySend).not.toHaveBeenCalled();
    expect(analyticsSend).not.toHaveBeenCalled();
    expect(recordQueueBreachIngestion).not.toHaveBeenCalled();
  });

  it.each(['topology', 'analytics'] as const)('preserves a typed %s owner refusal without a generic 500 or accepted effect', async (owner) => {
    const topologySend = jest.fn().mockReturnValue(owner === 'topology' ? throwError(() => ({ statusCode: 404, message: 'criteria not found' })) :
      of({ data: { accepted: true, event: { tenantId: 'tenant-a', eventId: 'evt-1' }, criteria: {} } }));
    const analyticsSend = jest.fn().mockReturnValue(throwError(() => ({ statusCode: 409,
      message: 'AI measurement replay conflicts with the original observation' })));
    (createInternalTcpClient as jest.Mock).mockReturnValueOnce({ send: topologySend }).mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();
    await expect(service.ingest('tenant-a', { tenantId: 'tenant-a', eventId: 'evt-1' })).rejects.toMatchObject({ status: owner === 'topology' ? 404 : 409 });
    expect(topologySend).toHaveBeenCalledTimes(1);
    expect(analyticsSend).toHaveBeenCalledTimes(owner === 'analytics' ? 1 : 0);
    expect(recordQueueBreachIngestion).not.toHaveBeenCalled();
  });

  it('refuses a topology-validated event that loses authoritative tenant binding before analytics', async () => {
    const topologySend = jest.fn().mockReturnValue(of({ data: { accepted: true, event: { tenantId: 'tenant-b', eventId: 'evt-1' }, criteria: {} } }));
    const analyticsSend = jest.fn();
    (createInternalTcpClient as jest.Mock).mockReturnValueOnce({ send: topologySend }).mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();
    await expect(service.ingest('tenant-a', { tenantId: 'tenant-a', eventId: 'evt-1' })).rejects.toMatchObject({ status: 403 });
    expect(analyticsSend).not.toHaveBeenCalled();
  });
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    process.env.INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
    jest.clearAllMocks();
  });

  it('validates measurements through topology before forwarding accepted events to analytics', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-1',
            tenantId: 'tenant-a',
            intent: 'queue_zone',
          },
          criteria: { ruleId: 'rule_queue_1', contributesToAnalytics: true },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    expect(createInternalTcpClient).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
        portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      }),
    );
    expect(createInternalTcpClient).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
        portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);

    await expect(
      service.ingest('tenant-a', {
        tenantId: 'tenant-a',
        eventId: 'evt-1',
      }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-1',
        downstream: { persisted: true },
      },
    });

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'ai-rule-measurements.validate' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { tenantId: 'tenant-a', eventId: 'evt-1' },
        internalToken: 'internal-token',
      }),
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { eventId: 'evt-1', tenantId: 'tenant-a', intent: 'queue_zone' },
        criteria: { ruleId: 'rule_queue_1', contributesToAnalytics: true },
        internalToken: 'internal-token',
      }),
    );
    expect(recordQueueBreachIngestion).toHaveBeenCalledWith(
      { eventId: 'evt-1', tenantId: 'tenant-a', intent: 'queue_zone' },
      'accepted',
    );
  });

  it('forwards LPR gate measurements through canonical analytics ingestion after topology validation', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-1',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-lpr-1' }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-lpr-1',
        downstream: { persisted: true },
      },
    });

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: {
          eventId: 'evt-lpr-1',
          tenantId: 'tenant-a',
          intent: 'lpr_gate',
          plateText: 'MH12AB1234',
        },
        criteria: { ruleId: 'rule_lpr_1' },
        internalToken: 'internal-token',
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);
  });

  it('does not depend on native LPR availability for accepted LPR gate measurements', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-native-down',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-lpr-native-down' }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-lpr-native-down',
        downstream: { persisted: true },
      },
    });
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({
          eventId: 'evt-lpr-native-down',
          intent: 'lpr_gate',
        }),
        criteria: { ruleId: 'rule_lpr_1' },
        internalToken: 'internal-token',
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);
    expect(createInternalTcpClient).not.toHaveBeenCalledWith(
      expect.objectContaining({
        hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
      }),
    );
  });

  it('reads the internal service token from the mounted token file when env token is absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'veyviz-api-token-'));
    const tokenPath = join(dir, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenPath, 'file-token\n', 'utf8');
    process.env.INTERNAL_SERVICE_TOKEN = '';
    process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenPath;
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-file-token',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });

    try {
      const service = new AiRuleMeasurementsService();
      await service.ingest('tenant-a', { eventId: 'evt-lpr-file-token' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'file-token',
        body: expect.objectContaining({
          eventId: 'evt-lpr-file-token',
          intent: 'lpr_gate',
        }),
      }),
    );
  });

  it('does not forward measurements that topology rejects by schedule', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: false,
          reason: 'outside_active_schedule',
          eventId: 'evt-2',
        },
      }),
    );
    const analyticsSend = jest.fn();
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-2' }),
    ).resolves.toEqual({
      data: {
        accepted: false,
        reason: 'outside_active_schedule',
        eventId: 'evt-2',
      },
    });
    expect(analyticsSend).not.toHaveBeenCalled();
  });

  describe('canonical V2 frame door', () => {
    const body = { eventId: 'frame-1', registryId: 'camera-1',sourceInstanceId:'source-1',observations:[{measurementBindingId:'binding-1'}] } as CanonicalCameraMeasurementFrameV2;
    const user: RequestUser = {
      sub: 'worker-1', tenantId: 'tenant-a', principalType: 'client',
      authnMethod: 'service-client-mtls', roles: [], permissions: [], raw: {},
    };
    function makeService(response: unknown) {
      const topologySend = jest.fn();
      const analyticsSend = jest.fn().mockReturnValue(response);
      (createInternalTcpClient as jest.Mock)
        .mockReturnValueOnce({ send: topologySend })
        .mockReturnValueOnce({ send: analyticsSend });
      const authority={authorize:jest.fn().mockResolvedValue(undefined)};
      return { service: new AiRuleMeasurementsService(authority as never), analyticsSend, topologySend,authority };
    }

    it.each(['accepted', 'duplicate', 'conflict'] as const)('preserves durable owner %s instead of inventing legacy acceptance', async (result) => {
      const fixture = makeService(of({ data: { eventId: 'frame-1', result } }));
      await expect(fixture.service.ingestFrame('tenant-a', body, user)).resolves.toEqual({ data: { eventId: 'frame-1', result } });
      expect(fixture.analyticsSend).toHaveBeenCalledWith(
        { cmd: 'analytics.measurement-frame.submit' },
        { tenantId: 'tenant-a', body, publisherId: 'worker-1', internalToken: 'internal-token' },
      );
      expect(fixture.topologySend).not.toHaveBeenCalled();
    });

    it('forwards fresh resolved authority outside the immutable old body and receipt',async()=>{
      const fixture=makeService(of({data:{eventId:'frame-1',result:'accepted'}}));
      const claim={version:1 as const,assignmentId:'queue',workGeneration:2,installationRef:'install',sessionEpoch:2,sourceInstanceId:'source-1'};
      const resolved={fence:{tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',workGeneration:2}};
      fixture.authority.authorize.mockResolvedValue(resolved as never);
      const original=structuredClone(body);
      await fixture.service.ingestFrame('tenant-a',body,user,writeMeasurementWorkHeader(claim));
      expect(fixture.authority.authorize).toHaveBeenCalledWith('tenant-a','camera-1',['binding-1'],user,claim,'source-1');
      expect(fixture.analyticsSend).toHaveBeenCalledWith({cmd:'analytics.measurement-frame.submit'},expect.objectContaining({body,assignmentAuthority:resolved.fence,publisherId:'worker-1'}));
      expect(body).toEqual(original);
    });

    it('returns stored per-binding outcomes only after an exact owner-resolved claim',async()=>{
      const topologySend=jest.fn(),analyticsSend=jest.fn().mockReturnValue(of({data:{scope:{tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',workGeneration:1,publisherId:'worker-1'},receipt:{eventId:'frame-1',result:'duplicate'},bindings:[{measurementBindingId:'queue',status:'current_applied'}]}}));
      (createInternalTcpClient as jest.Mock).mockReturnValueOnce({send:topologySend}).mockReturnValueOnce({send:analyticsSend});
      const claim={version:1 as const,assignmentId:'queue',workGeneration:1,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source'};
      const fence={tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker-1',installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active',expiresAt:new Date(Date.now()+120000).toISOString()};
      const work={authorize:jest.fn().mockResolvedValue({fence,authorityEventId:'ack',projectionSeq:1,calibrationVersion:1})};
      const service=new AiRuleMeasurementsService(work as never),header=writeMeasurementWorkHeader(claim);
      const frame={...body,observations:[{measurementBindingId:'queue'}]} as unknown as CanonicalCameraMeasurementFrameV2;
      await expect(service.ingestAssignedFrame('tenant-a',frame,user,header)).resolves.toEqual({data:{scope:{tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',workGeneration:1,publisherId:'worker-1'},receipt:{eventId:'frame-1',result:'duplicate'},bindings:[{measurementBindingId:'queue',status:'current_applied'}]}});
      expect(analyticsSend).toHaveBeenCalledWith({cmd:'analytics.measurement-frame.submit-assigned.v1'},expect.objectContaining({publisherId:'worker-1',assignmentAuthority:fence}));
      await expect(service.ingestAssignedFrame('tenant-a',frame,user)).rejects.toThrow();
      expect(analyticsSend).toHaveBeenCalledTimes(1);
      analyticsSend.mockReturnValueOnce(of({data:{scope:{tenantId:'tenant-a',registryId:'other',assignmentId:'queue',workGeneration:1,publisherId:'worker-1'},receipt:{eventId:'frame-1',result:'accepted'},bindings:[{measurementBindingId:'queue',status:'current_applied'}]}}));
      await expect(service.ingestAssignedFrame('tenant-a',frame,user,header)).rejects.toThrow('scope mismatch');
    });

    it('refuses malformed owner acknowledgments', async () => {
      const fixture = makeService(of({ data: { accepted: true } }));
      await expect(fixture.service.ingestFrame('tenant-a', body, user)).rejects.toThrow();
    });

    it.each([undefined, { ...user, principalType: 'user' as const }, { ...user, authnMethod: 'bearer' as const }, { ...user, tenantId: 'tenant-b' }])('requires matching authenticated machine identity', async (principal) => {
      const fixture = makeService(of({ data: { eventId: 'frame-1', result: 'accepted' } }));
      await expect(fixture.service.ingestFrame('tenant-a', body, principal)).rejects.toMatchObject({ name: 'ForbiddenException' });
      expect(fixture.analyticsSend).not.toHaveBeenCalled();
    });

    it('times out without an accepted acknowledgment or a second send', async () => {
      jest.useFakeTimers();
      try {
        const fixture = makeService(NEVER);
        const rejected = expect(fixture.service.ingestFrame('tenant-a', body, user)).rejects.toMatchObject({ code: 'TIMEOUT' });
        await jest.advanceTimersByTimeAsync(5001);
        await rejected;
        expect(fixture.analyticsSend).toHaveBeenCalledTimes(1);
      } finally { jest.useRealTimers(); }
    });
  });

  describe('exact crossing machine door', () => {
    const body = ExactCrossingObservationV1Schema.parse({
      contractVersion: 'analytics.crossing-observation.v1', sourceEventId: 'crossing-1',
      registryId: 'camera-1', boundaryId: 'entrance', geometryId: 'entrance',
      calibrationVersion: 1, projectionSeq: 6, measurementBindingId: 'entrance-crossings',
      bindingRevisionId: 'binding-1', bindingHash: 'sha256:' + 'a'.repeat(64),
      geometryRevisionId: 'geometry-1', observedAt: '2026-10-30T07:00:09.000Z',
      entryDelta: 2, exitDelta: 0, observationSequence: 42,
      progress: { processedFrom: '2026-10-30T07:00:00.000Z',
        completeThrough: '2026-10-30T07:00:10.000Z', unknownIntervals: [] },
    });
    const user: RequestUser = { sub: 'worker-1', tenantId: 'tenant-a', principalType: 'client',
      authnMethod: 'service-client-mtls', roles: [], permissions: [], raw: {} };
    const receipt = { contractVersion: 'analytics.crossing-observation.receipt.v1', status: 'accepted',
      sourceEventId: body.sourceEventId, registryId: body.registryId, boundaryId: body.boundaryId,
      observationSequence: body.observationSequence, observedAt: body.observedAt,
      completeThrough: body.progress.completeThrough };
    function makeService(response: unknown) {
      const topologySend = jest.fn(), analyticsSend = jest.fn().mockReturnValue(response);
      (createInternalTcpClient as jest.Mock).mockReturnValueOnce({ send: topologySend })
        .mockReturnValueOnce({ send: analyticsSend });
      return { service: new AiRuleMeasurementsService(), analyticsSend, topologySend };
    }

    it('forwards only verified tenant/publisher authority and correlates the durable receipt', async () => {
      const fixture = makeService(of({ data: receipt }));
      await expect(fixture.service.ingestCrossingObservation('tenant-a', body, user))
        .resolves.toEqual({ data: receipt });
      expect(fixture.analyticsSend).toHaveBeenCalledWith({ cmd: 'analytics.crossing-observation.submit' },
        { tenantId: 'tenant-a', publisherId: 'worker-1', body, internalToken: 'internal-token' });
      expect(fixture.topologySend).not.toHaveBeenCalled();
    });
    it('reconnects after an Analytics socket reset and resends the identical crossing for its receipt', async () => {
      const received: unknown[] = [];
      const server = createServer((socket) => {
        const peer = new JsonSocket(socket);
        peer.once('message', (packet) => {
          received.push({ pattern: packet.pattern, data: packet.data });
          if (received.length === 1) {
            socket.resetAndDestroy();
            return;
          }
          peer.sendMessage({ id: packet.id, response: { data: receipt }, isDisposed: true });
        });
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const client = new ClientTCP({ host: '127.0.0.1', port: (server.address() as AddressInfo).port });
      try {
        (createInternalTcpClient as jest.Mock).mockReturnValueOnce({ send: jest.fn() }).mockReturnValueOnce(client);
        await expect(new AiRuleMeasurementsService().ingestCrossingObservation('tenant-a', body, user))
          .resolves.toEqual({ data: receipt });
        const expected = { pattern: { cmd: 'analytics.crossing-observation.submit' },
          data: { tenantId: 'tenant-a', publisherId: user.sub, body, internalToken: 'internal-token' } };
        expect(received).toEqual([expected, expected]);
      } finally {
        client.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
    it('returns an unconfirmed 503 after two closed connections', async () => {
      const fixture = makeService(throwError(() => new Error('Connection closed')));
      await expect(fixture.service.ingestCrossingObservation('tenant-a', body, user))
        .rejects.toMatchObject({ status: 503, response: { code: 'CROSSING_ACCEPTANCE_UNCONFIRMED' } });
      expect(fixture.analyticsSend).toHaveBeenCalledTimes(2);
    });
    it.each([undefined, { ...user, principalType: 'user' as const },
      { ...user, authnMethod: 'bearer' as const }, { ...user, tenantId: 'tenant-b' }, { ...user, sub: ' ' }])
      ('rejects missing, human, bearer or foreign tenant authority before sending', async (principal) => {
        const fixture = makeService(of({ data: receipt }));
        await expect(fixture.service.ingestCrossingObservation('tenant-a', body, principal))
          .rejects.toMatchObject({ status: 403 });
        expect(fixture.analyticsSend).not.toHaveBeenCalled();
      });
    it.each([{ ...receipt, sourceEventId: 'another-event' }, { ...receipt, registryId: 'another-camera' },
      { ...receipt, observationSequence: 43 }, { ...receipt, completeThrough: '2026-10-30T07:00:11.000Z' },
      { ...receipt, status: 'duplicate' }, { transportAccepted: true }])
      ('does not accept a malformed or mismatched owner receipt', async (response) => {
        const fixture = makeService(of({ data: response }));
        await expect(fixture.service.ingestCrossingObservation('tenant-a', body, user))
          .rejects.toMatchObject({ status: 503 });
      });
    it.each([400, 403, 409])('preserves owner validation/scope/conflict refusal %s', async (statusCode) => {
      const fixture = makeService(throwError(() => ({ statusCode, message: 'Observation refused' })));
      await expect(fixture.service.ingestCrossingObservation('tenant-a', body, user))
        .rejects.toMatchObject({ status: statusCode });
      expect(fixture.analyticsSend).toHaveBeenCalledTimes(1);
    });
    it('returns an unconfirmed retryable failure without disclosing private persistence details', async () => {
      const fixture = makeService(throwError(() => ({ statusCode: 503, message: 'mongodb://private-secret' })));
      const error = await fixture.service.ingestCrossingObservation('tenant-a', body, user).catch((error) => error);
      expect(error.status).toBe(503);
      expect(error.getResponse()).toMatchObject({ code: 'CROSSING_ACCEPTANCE_UNCONFIRMED' });
      expect(JSON.stringify(error.getResponse())).not.toContain('private-secret');
      expect(fixture.analyticsSend).toHaveBeenCalledTimes(1);
    });
    it('preserves a bounded owner refusal code so a publisher can distinguish resync from replay conflict', async () => {
      const fixture = makeService(throwError(() => ({ statusCode: 409, code: 'configuration_stale',
        message: 'private configuration details' })));
      const error = await fixture.service.ingestCrossingObservation('tenant-a', body, user).catch((error) => error);
      expect(error.status).toBe(409);
      expect(error.getResponse()).toMatchObject({ code: 'configuration_stale' });
      expect(JSON.stringify(error.getResponse())).not.toContain('private configuration details');
    });
    it('times out without an accepted acknowledgement or a second send', async () => {
      jest.useFakeTimers();
      try {
        const fixture = makeService(NEVER);
        const rejected = expect(fixture.service.ingestCrossingObservation('tenant-a', body, user))
          .rejects.toMatchObject({ status: 503 });
        await jest.advanceTimersByTimeAsync(5001);
        await rejected;
        expect(fixture.analyticsSend).toHaveBeenCalledTimes(1);
      } finally { jest.useRealTimers(); }
    });
  });
});
