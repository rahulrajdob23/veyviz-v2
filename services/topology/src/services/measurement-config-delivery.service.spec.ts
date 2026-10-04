import { of, throwError } from 'rxjs';
import { ClientProxyFactory } from '@nestjs/microservices';
import { MeasurementConfigDeliveryService } from './measurement-config-delivery.service';

describe('durable measurement configuration delivery', () => {
  const row = {
    tenantId: 'tenant',
    registryId: 'camera',
    calibrationVersion: 2,
    projectionSeq: 3,
    projection: {},
  };
  const ack = {
    data: { status: 'accepted', registryId: 'camera', calibrationVersion: 2, projectionSeq: 3 },
  };
  let send: jest.Mock, update: jest.Mock, service: MeasurementConfigDeliveryService;
  const oldEnv = new Map(
    ['INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE', 'INTERNAL_SERVICE_TLS_ENABLED'].map(
      (key) => [key, process.env[key]],
    ),
  );
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'isolated-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    send = jest.fn().mockReturnValue(of(ack));
    jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({ send, close: jest.fn() } as any);
    update = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }) });
    const find = jest.fn().mockReturnValue({
      sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => [row] }) }) }),
    });
    service = new MeasurementConfigDeliveryService({ find, updateOne: update } as any);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const [key, value] of oldEnv)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
  it('marks only an exact accepted or duplicate identity delivered', async () => {
    await service.drain();
    expect(send).toHaveBeenCalledWith(
      { cmd: 'analytics.measurement-config.project' },
      { tenantId: 'tenant', projection: {}, internalToken: 'isolated-test-token' },
    );
    expect(update.mock.calls[0][1].$set.deliveredAt).toBeInstanceOf(Date);
  });
  it.each(['stale', 'conflict', 'mismatch', 'timeout'])(
    'retains %s for durable retry without fabricating delivery',
    async (kind) => {
      send.mockReturnValue(
        kind === 'timeout'
          ? throwError(() => new Error('timed out'))
          : of({
              data: {
                ...ack.data,
                status: kind === 'mismatch' ? 'accepted' : kind,
                projectionSeq: kind === 'mismatch' ? 4 : 3,
              },
            }),
      );
      await service.drain();
      expect(update.mock.calls[0][1].$set.deliveredAt).toBeUndefined();
      expect(update.mock.calls[0][1].$set.nextAttemptAt).toBeInstanceOf(Date);
    },
  );
  it('reads only a valid capability response for the authenticated tenant', async () => {
    const data = {
      schemaVersion: 2,
      tenantId: 'tenant',
      evaluatorVersion: 'scalar-v2-1',
      available: true,
      supportedPredicates: ['queue_depth', 'occupancy_count'],
      supportedMeasurementKinds: ['queue_depth', 'occupancy'],
    };
    send.mockReturnValue(of({ data }));
    expect(await service.readCapabilities('tenant')).toEqual(data);
    send.mockReturnValue(of({ data: { ...data, tenantId: 'foreign' } }));
    expect(await service.readCapabilities('tenant')).toBeNull();
    send.mockReturnValue(of({ data: { ...data, allReady: true } }));
    expect(await service.readCapabilities('tenant')).toBeNull();
  });
});
