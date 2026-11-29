import { of, throwError } from 'rxjs';
import { ClientProxyFactory } from '@nestjs/microservices';
import { MeasurementConfigDeliveryService, resolveMeasurementAnalyticsTlsOptions } from './measurement-config-delivery.service';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolvePolicyAuditTlsOptions } from './policy-audit.service';

describe('Analytics owner transport', () => {
  it('inherits global transport only when the owner setting is absent', () => {
    expect(resolveMeasurementAnalyticsTlsOptions({ INTERNAL_SERVICE_TLS_ENABLED: 'false' })).toBeUndefined();
    expect(() => resolveMeasurementAnalyticsTlsOptions({ INTERNAL_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_CA_CERT_FILE: 'missing-ca.crt' })).toThrow('missing or unreadable');
  });
  it('explicit false affects only Analytics and retains policy-audit TLS', () => {
    const env = { ANALYTICS_SERVICE_TLS_ENABLED: ' false ', INTERNAL_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_CA_CERT_FILE: 'missing-ca.crt' };
    expect(resolveMeasurementAnalyticsTlsOptions(env)).toBeUndefined();
    expect(() => resolvePolicyAuditTlsOptions(env)).toThrow('missing or unreadable');
    expect(env.INTERNAL_SERVICE_TLS_ENABLED).toBe('true');
  });
  it('explicit true validates the mounted CA and hostname despite global false', () => {
    const directory = mkdtempSync(join(tmpdir(), 'measurement-analytics-tls-'));
    const ca = join(directory, 'ca.crt');
    writeFileSync(ca, 'test-ca');
    try {
      expect(resolveMeasurementAnalyticsTlsOptions({ ANALYTICS_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_TLS_ENABLED: 'false', INTERNAL_SERVICE_CA_CERT_FILE: ca }, 'analytics-service')).toEqual({ ca: [Buffer.from('test-ca')], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'analytics-service' });
    } finally { rmSync(directory, { recursive: true, force: true }); }
    expect(() => resolveMeasurementAnalyticsTlsOptions({ ANALYTICS_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_CA_CERT_FILE: ca })).toThrow('missing or unreadable');
  });
  it.each(['', 'off', '0', 'yes'])('rejects invalid owner setting %j', (setting) => {
    expect(() => resolveMeasurementAnalyticsTlsOptions({ ANALYTICS_SERVICE_TLS_ENABLED: setting })).toThrow('must be true or false');
  });
});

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
    ['INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE', 'INTERNAL_SERVICE_TLS_ENABLED', 'ANALYTICS_SERVICE_TLS_ENABLED', 'ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST', 'ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'].map(
      (key) => [key, process.env[key]],
    ),
  );
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'isolated-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    delete process.env.ANALYTICS_SERVICE_TLS_ENABLED;
    for (const key of ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST', 'ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT']) delete process.env[key];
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
  it('reads only the exact owner output scope and rejects mismatched responses',async()=>{
    const snapshot={data:{tenantId:'tenant',registryId:'camera',measurementBindingIds:[],calibrationVersion:2,projectionSeq:3,complete:true,hasRetainedMembership:false,legacyEligible:true,assignments:[]}};
    send.mockReturnValueOnce(of({data:{version:1,tenantId:'tenant',registryId:'camera',calibrationVersion:2,projectionSeq:3,bindings:[]}}));
    await expect(service.readCurrentOutput(snapshot,{})).resolves.toMatchObject({data:{tenantId:'tenant',registryId:'camera'}});
    expect(send).toHaveBeenCalledWith({cmd:'analytics.measurements.current-output.read.v1'},expect.objectContaining({version:1,snapshot,projection:{},internalToken:'isolated-test-token'}));
    send.mockReturnValueOnce(of({data:{version:1,tenantId:'other',registryId:'camera',calibrationVersion:2,projectionSeq:3,bindings:[]}}));
    await expect(service.readCurrentOutput(snapshot,{})).rejects.toThrow('SCOPE_MISMATCH');
  });
  it('marks only an exact accepted or duplicate identity delivered', async () => {
    await service.drain();
    expect(send).toHaveBeenCalledWith(
      { cmd: 'analytics.measurement-config.project' },
      { tenantId: 'tenant', projection: {}, internalToken: 'isolated-test-token' },
    );
    expect(update.mock.calls[0][1].$set.deliveredAt).toBeInstanceOf(Date);
  });
  it('records only Analytics configuration custody; an ACK cannot mark a machine applied or first output ready', async () => {
    await service.drain();
    expect(update.mock.calls[0][1]).toEqual({
      $set: { deliveredAt: expect.any(Date), deliveryStatus: 'accepted' },
      $unset: { nextAttemptAt: 1 },
      $inc: { deliveryAttempts: 1 },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('shares the explicit plaintext Analytics transport across capabilities and durable delivery', async () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    process.env.ANALYTICS_SERVICE_TLS_ENABLED = 'false';
    const data = { schemaVersion: 2, tenantId: 'tenant', evaluatorVersion: 'scalar-v2-1', available: true, supportedPredicates: ['occupancy_count'], supportedMeasurementKinds: ['occupancy'] };
    send.mockReturnValueOnce(of({ data })).mockReturnValueOnce(of(ack));
    expect(await service.readCapabilities('tenant')).toEqual(data);
    await service.drain();
    expect(ClientProxyFactory.create).toHaveBeenCalledTimes(1);
    expect(ClientProxyFactory.create).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ host: 'analytics-service', port: 7001, tlsOptions: undefined }) }));
    expect(send.mock.calls.map(([pattern]) => pattern.cmd)).toEqual(['analytics.measurement-capabilities.read', 'analytics.measurement-config.project']);
    expect(update.mock.calls[0][1].$set.deliveredAt).toBeInstanceOf(Date);
  });
  it('requires an owner capability scope matching the requested camera', async () => {
    const data = { schemaVersion: 2, tenantId: 'tenant', evaluatorVersion: 'scalar-v2-1', available: false,
      acquisitionAvailable: true, ruleEvaluationAvailable: false, supportedPredicates: [], supportedMeasurementKinds: ['line_crossing'],
      exactCrossingScope: { registryId: 'camera', boundaryIds: ['line'] } };
    send.mockReturnValue(of({ data }));
    expect(await service.readCapabilities('tenant', 'camera')).toEqual(data);
    expect(send).toHaveBeenCalledWith({ cmd: 'analytics.measurement-capabilities.read' },
      { tenantId: 'tenant', registryId: 'camera', internalToken: 'isolated-test-token' });
    expect(await service.readCapabilities('tenant', 'other')).toBeNull();
    expect(await service.readCapabilities('tenant')).toBeNull();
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
