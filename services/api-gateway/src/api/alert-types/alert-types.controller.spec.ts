import 'reflect-metadata';
import { AlertTypesController } from './alert-types.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { PATH_METADATA } from '@nestjs/common/constants';
import { AlertTypesGatewayContract } from './alert-types.service-contract';
import { readFileSync } from 'node:fs';

describe('AlertTypesController', () => {
  it('keeps public route metadata and tenant forwarding pinned to the service contract', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AlertTypesController)).toEqual(
      'api/alert-types',
    );
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, AlertTypesController),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata('design:paramtypes', AlertTypesController),
    ).toEqual([AlertTypesGatewayContract]);
  });

  it('keeps read-only listing separate from configure-only mutations', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, AlertTypesController.prototype.list),
    ).toEqual(['admin', 'viewer']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, AlertTypesController.prototype.list),
    ).toEqual(['alerts.alerts.read']);

    for (const handler of [
      AlertTypesController.prototype.create,
      AlertTypesController.prototype.loadDefaults,
      AlertTypesController.prototype.update,
      AlertTypesController.prototype.remove,
    ]) {
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['admin']);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
        'alerts.types.configure',
      ]);
    }
  });

  it('forwards load-defaults requests to the taxonomy service', async () => {
    const service = {
      list: jest.fn(),
      create: jest.fn(),
      loadDefaults: jest.fn().mockResolvedValue({ ok: true }),
      update: jest.fn(),
      delete: jest.fn(),
    };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
    );

    await controller.loadDefaults(
      {
        category: 'suspicious',
      } as any,
      'tenant-a',
    );

    expect(service.loadDefaults).toHaveBeenCalledWith(
      {
        category: 'suspicious',
      },
      'tenant-a',
    );
  });

  it('forwards every public alert taxonomy action to the service with the tenant id unchanged', async () => {
    const service = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'created' }),
      loadDefaults: jest.fn().mockResolvedValue({ loaded: true }),
      update: jest.fn().mockResolvedValue({ id: 'updated' }),
      delete: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
    );

    await controller.list('tenant-a');
    await controller.create({ name: 'Loitering' } as any, 'tenant-a');
    await controller.loadDefaults(
      { category: 'suspicious' } as any,
      'tenant-a',
    );
    await controller.update(
      { id: 'type-1' },
      { enabled: false } as any,
      'tenant-a',
    );
    await controller.remove({ id: 'type-1' }, 'tenant-a');

    expect(service.list).toHaveBeenCalledWith('tenant-a');
    expect(service.create).toHaveBeenCalledWith(
      { name: 'Loitering' },
      'tenant-a',
    );
    expect(service.loadDefaults).toHaveBeenCalledWith(
      { category: 'suspicious' },
      'tenant-a',
    );
    expect(service.update).toHaveBeenCalledWith(
      'type-1',
      { enabled: false },
      'tenant-a',
    );
    expect(service.delete).toHaveBeenCalledWith('type-1', 'tenant-a');
  });

  it('forwards trace headers as internal RPC metadata without changing tenant semantics', async () => {
    const service = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      loadDefaults: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
    );

    await controller.list('tenant-a', {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00',
      tracestate: 'vendor=state',
      requestId: 'req-123',
      correlationId: 'corr-456',
    });

    expect(service.list).toHaveBeenCalledWith('tenant-a', {
      trace: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00',
        tracestate: 'vendor=state',
        requestId: 'req-123',
        correlationId: 'corr-456',
      },
    });
  });

  it('guards Phase 9D internal RPC adoption in the alert-types service path', () => {
    const source = readFileSync('src/services/alert-types.service.ts', 'utf8');

    expect(source).toContain('sendNestTcpInternalRpc');
    for (const command of [
      'alert-types.list',
      'alert-types.create',
      'alert-types.load-defaults',
      'alert-types.update',
      'alert-types.delete',
    ]) {
      expect(source).toContain(command);
    }
    expect(source).toContain('CircuitBreaker');
    expect(source).toContain('timeoutPolicy');
    expect(source).toContain('toRpcErrorEnvelope');
    expect(source.match(/options\?\.trace/g)?.length).toBeGreaterThanOrEqual(5);
    expect(source).toContain('trace,');
  });
});
