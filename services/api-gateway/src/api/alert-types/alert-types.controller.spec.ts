import 'reflect-metadata';
import { AlertTypesController } from './alert-types.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { PATH_METADATA } from '@nestjs/common/constants';
import { AlertTypesGatewayContract } from './alert-types.service-contract';
import { DrawingRevisionsService } from '../topology/drawing-revisions.service';
import { readFileSync } from 'node:fs';

/** Nothing stands on the type, so the delete goes through untouched. */
const noDrawingRules = () =>
  ({
    alertTypeReferences: jest.fn().mockResolvedValue({ data: [] }),
  }) as unknown as DrawingRevisionsService;

describe('AlertTypesController', () => {
  it('keeps public route metadata and tenant forwarding pinned to the service contract', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AlertTypesController)).toEqual(
      'api/alert-types',
    );
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, AlertTypesController),
    ).toBeUndefined();
    // The second dependency IS the referential guard on delete (pack-14 §2.1). Pinned here so it
    // cannot be dropped without this test noticing.
    expect(
      Reflect.getMetadata('design:paramtypes', AlertTypesController),
    ).toEqual([AlertTypesGatewayContract, DrawingRevisionsService]);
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
      noDrawingRules(),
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
      noDrawingRules(),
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
      noDrawingRules(),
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

  /**
   * pack-14 §2.1. A delete that went through would leave a live rule pointing at an alert type
   * that no longer exists — an alert the operator configured that can never be raised, and nothing
   * on any screen to say why.
   */
  it('refuses to delete an alert type an active drawing rule stands on', async () => {
    const service = {
      list: jest
        .fn()
        .mockResolvedValue([{ id: 'type-1', key: 'crowd_threshold' }]),
      create: jest.fn(),
      loadDefaults: jest.fn(),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue({ ok: true }),
    };
    const drawingRules = {
      alertTypeReferences: jest.fn().mockResolvedValue({
        data: [
          { ruleId: 'rule-a', registryId: 'agent-1-cam-01', name: 'Lobby' },
        ],
      }),
    };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
      drawingRules as unknown as DrawingRevisionsService,
    );

    await expect(
      controller.remove({ id: 'type-1' }, 'tenant-a'),
    ).rejects.toMatchObject({
      response: {
        code: 'alert_type_referenced',
        alertTypeKey: 'crowd_threshold',
      },
    });
    expect(drawingRules.alertTypeReferences).toHaveBeenCalledWith(
      'tenant-a',
      'crowd_threshold',
    );
    expect(service.delete).not.toHaveBeenCalled();
  });

  it.each([
    [{ enabled: false }, 'disable, remap, or change scope for'],
    [{ scope: { siteIds: ['site-b'] } }, 'disable, remap, or change scope for'],
    [{ key: 'renamed_type' }, 'disable, remap, or change scope for'],
  ])(
    'refuses unsafe updates to an alert type with active rules (%j)',
    async (patch, action) => {
      const service = {
        list: jest
          .fn()
          .mockResolvedValue([{ id: 'type-1', key: 'crowd_threshold' }]),
        update: jest.fn(),
      };
      const drawingRules = {
        alertTypeReferences: jest.fn().mockResolvedValue({
          data: [
            { ruleId: 'rule-a', registryId: 'agent-1-cam-01', name: 'Lobby' },
          ],
        }),
      };
      const controller = new AlertTypesController(
        service as unknown as AlertTypesGatewayContract,
        drawingRules as unknown as DrawingRevisionsService,
      );

      await expect(
        controller.update({ id: 'type-1' }, patch as any, 'tenant-a'),
      ).rejects.toMatchObject({
        response: {
          code: 'alert_type_referenced',
          message: expect.stringContaining(action),
        },
      });
      expect(drawingRules.alertTypeReferences).toHaveBeenCalledWith(
        'tenant-a',
        'crowd_threshold',
      );
      expect(service.update).not.toHaveBeenCalled();
    },
  );

  it('fails closed when the rules owner cannot be asked', async () => {
    const service = {
      list: jest
        .fn()
        .mockResolvedValue([{ id: 'type-1', key: 'crowd_threshold' }]),
      create: jest.fn(),
      loadDefaults: jest.fn(),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue({ ok: true }),
    };
    const drawingRules = {
      alertTypeReferences: jest
        .fn()
        .mockRejectedValue(new Error('topology unreachable')),
    };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
      drawingRules as unknown as DrawingRevisionsService,
    );

    await expect(
      controller.remove({ id: 'type-1' }, 'tenant-a'),
    ).rejects.toThrow(/topology unreachable/);
    expect(service.delete).not.toHaveBeenCalled();
  });

  it('leaves a type this tenant does not have to its own owner', async () => {
    const service = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      loadDefaults: jest.fn(),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue({ ok: true }),
    };
    const drawingRules = { alertTypeReferences: jest.fn() };
    const controller = new AlertTypesController(
      service as AlertTypesGatewayContract,
      drawingRules as unknown as DrawingRevisionsService,
    );

    await controller.remove({ id: 'type-missing' }, 'tenant-a');

    expect(drawingRules.alertTypeReferences).not.toHaveBeenCalled();
    expect(service.delete).toHaveBeenCalledWith('type-missing', 'tenant-a');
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
