jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { ForbiddenException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { OperationsLedgerService } from './operations-ledger.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('OperationsLedgerService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  });

  it('targets the operations-ledger owner service before analytics compatibility', async () => {
    const send = jest.fn().mockReturnValue(of([{ id: 'op-1' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);

    await service.listEvents({
      tenantId: 'tenant-a',
      query: {},
      user: {
        sub: 'user-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['operations.ledger.read'],
        raw: {},
      },
    });

    expect(mockedCreateInternalTcpClient).toHaveBeenCalledWith({
      hostEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_HOST',
        'OPERATIONS_LEDGER_HOST',
        'ANALYTICS_SERVICE_HOST',
        'ANALYTICS_HOST',
      ],
      portEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_PORT',
        'OPERATIONS_LEDGER_PORT',
        'ANALYTICS_SERVICE_PORT',
        'ANALYTICS_PORT',
      ],
      defaultHost: 'operations-ledger-service',
      defaultPort: 7001,
    });
  });

  it('lists events through the operations-ledger target with camera object scope', async () => {
    const send = jest.fn().mockReturnValue(of([{ id: 'op-1' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.listEvents({
        tenantId: 'tenant-a',
        query: { siteId: 'fuel-1', status: 'open', limit: '50' },
        user: {
          sub: 'user-1',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: ['operations.ledger.read'],
          raw: {},
        },
        sourceIp: '127.0.0.1',
      }),
    ).resolves.toEqual([{ id: 'op-1' }]);

    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.ledger.read',
      user: expect.objectContaining({ sub: 'user-1' }),
      sourceIp: '127.0.0.1',
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.events' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'fuel-1',
        status: 'open',
        limit: '50',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-token',
      }),
    );
  });

  it('upserts areas through the operations-ledger target with actor and camera scope', async () => {
    const send = jest.fn().mockReturnValue(of({ id: 'area-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.upsertArea({
        tenantId: 'tenant-a',
        body: {
          id: 'area-1',
          siteId: 'site-1',
          name: 'Area 1',
          areaType: 'queue',
          cameraIds: ['cam-1'],
          drawingRefs: [
            {
              registryId: 'cam-1',
              calibrationVersion: 1,
              lineIds: [],
              polygonIds: ['poly-1'],
            },
          ],
          enabledRulePackIds: ['occupancy_above_limit'],
          enabled: true,
        },
        user: {
          sub: 'admin-1',
          jti: 'request-1',
          tenantId: 'tenant-a',
          roles: ['admin'],
          permissions: ['operations.context.write'],
          raw: {},
        },
        sourceIp: '127.0.0.1',
      }),
    ).resolves.toEqual({ id: 'area-1' });

    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.context.write',
      user: expect.objectContaining({ sub: 'admin-1' }),
      sourceIp: '127.0.0.1',
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.areas.upsert' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        allowedCameraIds: ['cam-1'],
        body: expect.objectContaining({
          id: 'area-1',
          siteId: 'site-1',
          actorId: 'admin-1',
          actorRole: 'admin',
          requestId: 'request-1',
        }),
        internalToken: 'test-token',
      }),
    );
  });

  it('sends review actor details without requiring a separate report tab', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ id: 'op-1', status: 'resolved' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: objectAuth.resolveAllowedCameraIds,
    } as never);

    await service.reviewEvent({
      tenantId: 'tenant-a',
      eventId: 'op-1',
      body: { status: 'resolved', note: 'Checked with supervisor' },
      user: {
        sub: 'user-1',
        jti: 'request-1',
        tenantId: 'tenant-a',
        roles: ['supervisor'],
        permissions: ['operations.events.review'],
        raw: {},
      },
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.events.review' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventId: 'op-1',
        allowedCameraIds: ['cam-1'],
        body: {
          status: 'resolved',
          note: 'Checked with supervisor',
          actorId: 'user-1',
          actorRole: 'supervisor',
          requestId: 'request-1',
        },
        internalToken: 'test-token',
      }),
    );
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.events.review',
      user: expect.objectContaining({ sub: 'user-1' }),
      sourceIp: undefined,
    });
  });

  it('lists generic rule templates through analytics', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of([{ id: 'controlled_area_entry_outside_window' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn(),
    } as never);

    await expect(service.listRuleTemplates('tenant-a')).resolves.toEqual([
      { id: 'controlled_area_entry_outside_window' },
    ]);

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.rule_templates' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
      }),
    );
  });

  it('preserves disabled-module errors from analytics as forbidden responses', async () => {
    const send = jest.fn().mockReturnValue(
      throwError(() => ({
        statusCode: 403,
        message: 'Operations Ledger is not enabled for this tenant or site.',
      })),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn(),
    } as never);

    await expect(service.listRuleTemplates('tenant-a')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.listRuleTemplates('tenant-a')).rejects.toThrow(
      'Operations Ledger is not enabled for this tenant or site.',
    );
  });

  it('rejects disabled tenants before sending Operations Ledger requests to analytics', async () => {
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({
      'tenant-a': { topLevel: { operationsLedger: false } },
    });
    const send = jest.fn().mockReturnValue(of([]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.listEvents({
        tenantId: 'tenant-a',
        query: {},
        user: {
          sub: 'user-1',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: ['operations.ledger.read'],
          raw: {},
        },
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(objectAuth.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('creates exception decisions with actor details', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ id: 'op-1', status: 'authorized' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: objectAuth.resolveAllowedCameraIds,
    } as never);

    await service.decideException({
      tenantId: 'tenant-a',
      exceptionId: 'op-1',
      body: { decision: 'authorized', note: 'Verified with manager' },
      user: {
        sub: 'user-1',
        jti: 'request-1',
        tenantId: 'tenant-a',
        roles: ['supervisor'],
        permissions: ['operations.events.review'],
        raw: {},
      },
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.exceptions.decision' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        exceptionId: 'op-1',
        allowedCameraIds: ['cam-1'],
        body: {
          decision: 'authorized',
          note: 'Verified with manager',
          actorId: 'user-1',
          actorRole: 'supervisor',
          requestId: 'request-1',
        },
        internalToken: 'test-token',
      }),
    );
  });
});
