import { TaxonomyFenceService, calibrationAlertTypeKeys } from './taxonomy-fence.service';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { of } from 'rxjs';

describe('taxonomy transaction fence', () => {
  const read = (value: unknown) => ({ session: () => ({ lean: () => ({ exec: async () => value }) }) });

  it('includes V2-only and disabled draft mappings in the fence keys', () => {
    expect(calibrationAlertTypeKeys({ entranceLines: [], perimeterPolygons: [], drawingRuleSet: {
      rules: [{ alertTypeKey: 'queue', enabled: false }, { alertTypeKey: 'queue' }],
    } } as never)).toEqual(['queue']);
  });

  it('does not contact taxonomy for unmapped writes and refuses mapped writes without a transaction', async () => {
    const service = new TaxonomyFenceService({} as never, {} as never, {} as never, {} as never, {} as never);
    await expect(service.resolve(null, 'tenant', [])).resolves.toEqual({});
    await expect(service.resolve(null, 'tenant', ['queue'])).rejects.toThrow('require transactions');
  });

  it('uses the Alerts transport flag instead of the global TLS default', async () => {
    const previous = {
      token: process.env.INTERNAL_SERVICE_TOKEN,
      alertsHost: process.env.ALERTS_SERVICE_HOST,
      alertsTls: process.env.ALERTS_SERVICE_TLS_ENABLED,
      globalTls: process.env.INTERNAL_SERVICE_TLS_ENABLED,
    };
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.ALERTS_SERVICE_HOST = 'alerts-owner';
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    const client = { send: jest.fn(() => of([])), close: jest.fn() };
    const create = jest.spyOn(ClientProxyFactory, 'create').mockReturnValue(client as never);
    const service = new TaxonomyFenceService({} as never, {} as never, {} as never, {} as never, {} as never);

    try {
      await service['sendAlerts']('alert-types.list', { tenantId: 'tenant' });
      expect(create).toHaveBeenCalledWith({
        transport: Transport.TCP,
        options: { host: 'alerts-owner', port: 7001, tlsOptions: undefined },
      });
    } finally {
      create.mockRestore();
      for (const [key, value] of Object.entries({
        INTERNAL_SERVICE_TOKEN: previous.token,
        ALERTS_SERVICE_HOST: previous.alertsHost,
        ALERTS_SERVICE_TLS_ENABLED: previous.alertsTls,
        INTERNAL_SERVICE_TLS_ENABLED: previous.globalTls,
      })) value === undefined ? delete process.env[key] : process.env[key] = value;
    }
  });

  it('does not reacquire a fence when a delayed reservation replays after completion', async () => {
    const fences = { findById: jest.fn(() => read({ keys: ['queue'], status: 'finished' })), updateOne: jest.fn() };
    const outbox = { withTransaction: (_label: string, callback: (session: object) => unknown) => callback({}) };
    const service = new TaxonomyFenceService(fences as never, {} as never, {} as never, {} as never, outbox as never);
    await expect(service.reserve({ tenantId: 'tenant', operationId: 'op', keys: ['queue'] })).resolves.toMatchObject({ status: 'finished' });
    expect(fences.updateOne).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { tenantId: 'tenant', operationId: 'op', keys: ['queue'], status: 'pending' },
    { tenantId: 'another', operationId: 'op', keys: ['queue'], status: 'applied' },
    { tenantId: 'tenant', operationId: 'op', keys: ['other'], status: 'applied' },
  ])('refuses premature or mismatched completion without changing a fence (%j)', async (receipt) => {
    const outbox = { withTransaction: jest.fn() };
    const service = new TaxonomyFenceService({} as never, {} as never, {} as never, {} as never, outbox as never);
    jest.spyOn(service as any, 'sendAlerts').mockResolvedValue(receipt);
    await expect(service.finish({ tenantId: 'tenant', operationId: 'op', keys: ['queue'] })).rejects.toThrow('no matching terminal');
    expect(outbox.withTransaction).not.toHaveBeenCalled();
  });
});
