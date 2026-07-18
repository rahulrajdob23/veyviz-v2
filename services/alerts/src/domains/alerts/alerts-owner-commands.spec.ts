import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AppService } from '../../app.service';
import { AlertsDomainService } from './alerts.service';

type AlertRow = Record<string, any>;
const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

beforeEach(() => {
  process.env.WATCHLIST_REDIS_URL = '';
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
});

afterAll(() => {
  process.env.INTERNAL_SERVICE_TOKEN = originalToken;
});

describe('Alerts owner detail and acknowledgement commands', () => {
  it('returns authoritative tenant, scope, time, and lifecycle fields on every list refresh', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);
    const query = { page: 1, limit: 20 };

    const initial = await service.list(query, 'tenant-a');
    expect(initial.data).toEqual([
      expect.objectContaining({
        id: 'alert-1',
        tenantId: 'tenant-a',
        cameraId: 'camera-1',
        siteId: 'site-a',
        agentId: 'agent-a',
        ts: 1780000000000,
        status: 'new',
      }),
    ]);

    await service.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      acknowledgementInput('mobile-ack-refresh'),
    );
    const acknowledged = await service.list(query, 'tenant-a');
    expect(acknowledged.data[0]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        status: 'ack',
        acknowledgement: expect.objectContaining({
          idempotencyKey: 'mobile-ack-refresh',
          acknowledgedAt: expect.any(Date),
        }),
      }),
    );

    row.status = 'resolved';
    const resolved = await service.list(query, 'tenant-a');
    expect(resolved.data[0]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        status: 'resolved',
        acknowledgement: expect.objectContaining({
          idempotencyKey: 'mobile-ack-refresh',
        }),
      }),
    );
  });

  it('returns detail only for the requested tenant and camera object scope', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);

    await expect(
      service.getAlertDetail('alert-1', 'tenant-a', ['camera-1']),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'alert-1',
        tenantId: 'tenant-a',
        cameraId: 'camera-1',
        status: 'new',
      }),
    );
    await expect(
      service.getAlertDetail('alert-1', 'tenant-b', ['camera-1']),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getAlertDetail('alert-1', 'tenant-a', ['camera-2']),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('atomically acknowledges once and returns the persisted receipt on replay', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);
    const input = {
      idempotencyKey: 'mobile-ack-1',
      actorId: 'user-1',
      actorType: 'user' as const,
      actorRole: 'admin',
      permissionId: 'alerts.alerts.write',
      requestId: 'request-1',
      sourceIp: '192.0.2.10',
      userAgent: 'Veyviz Mobile/1.0',
      note: 'Reviewed on patrol',
    };

    const first = await service.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      input,
    );
    const replay = await service.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      input,
    );

    expect(replay).toEqual(first);
    expect(model.transitions).toBe(1);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'alert-1',
        tenantId: 'tenant-a',
        cameraId: 'camera-1',
        status: 'new',
      }),
      expect.any(Object),
      { new: true, lean: true },
    );
    expect(first).toEqual({
      id: 'alert-1',
      tenantId: 'tenant-a',
      status: 'ack',
      acknowledgement: expect.objectContaining({
        idempotencyKey: 'mobile-ack-1',
        actorId: 'user-1',
        permissionId: 'alerts.alerts.write',
        cameraId: 'camera-1',
        requestId: 'request-1',
        acknowledgedAt: expect.any(Date),
      }),
    });
  });

  it('denies cross-tenant acknowledgement without changing owner state', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);

    await expect(
      service.acknowledgeAlert(
        'alert-1',
        'tenant-b',
        ['camera-1'],
        acknowledgementInput('mobile-ack-tenant-b'),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(row.status).toBe('new');
    expect(row.acknowledgement).toBeUndefined();
    expect(model.transitions).toBe(0);
  });

  it('does not report success when a concurrent write stores no acknowledgement', async () => {
    const row = alertRow();
    const model = modelFor(row, { suppressUpdates: true });
    const service = createService(model);

    await expect(
      service.acknowledgeAlert(
        'alert-1',
        'tenant-a',
        ['camera-1'],
        acknowledgementInput('mobile-ack-failed'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(row.status).toBe('new');
  });

  it('rejects reuse with a different idempotency key', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);
    await service.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      acknowledgementInput('mobile-ack-original'),
    );

    await expect(
      service.acknowledgeAlert(
        'alert-1',
        'tenant-a',
        ['camera-1'],
        acknowledgementInput('mobile-ack-different'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(model.transitions).toBe(1);
  });

  it('rejects cross-actor replay even when the idempotency key matches', async () => {
    const row = alertRow();
    const model = modelFor(row);
    const service = createService(model);
    const original = acknowledgementInput('mobile-ack-shared');
    await service.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      original,
    );

    await expect(
      service.acknowledgeAlert(
        'alert-1',
        'tenant-a',
        ['camera-1'],
        { ...original, actorId: 'user-2' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(model.transitions).toBe(1);
  });
});

describe('Alerts owner command boundary', () => {
  it('passes normalized permission and object-scope inputs to detail', async () => {
    const appService = {
      getAlertDetail: jest.fn().mockResolvedValue({ id: 'alert-1' }),
    };
    const service = createDomainService(appService);

    await expect(
      service.detail({
        tenantId: ' tenant-a ',
        internalToken: 'internal-test-token',
        id: ' alert-1 ',
        permissionId: 'ALERTS.ALERTS.READ',
        allowedCameraIds: [' camera-1 ', 'camera-1'],
      }),
    ).resolves.toEqual({ id: 'alert-1' });
    expect(appService.getAlertDetail).toHaveBeenCalledWith(
      'alert-1',
      'tenant-a',
      ['camera-1'],
    );
  });

  it('requires the write permission and a resolved camera scope', async () => {
    const service = createDomainService({ acknowledgeAlert: jest.fn() });
    const base = {
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      id: 'alert-1',
      idempotencyKey: 'mobile-ack-1',
      actorId: 'user-1',
    };

    await expect(
      service.acknowledge({
        ...base,
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['camera-1'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.acknowledge({
        ...base,
        permissionId: 'alerts.alerts.write',
        allowedCameraIds: undefined as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('forwards bounded actor and request audit metadata', async () => {
    const appService = {
      acknowledgeAlert: jest.fn().mockResolvedValue({
        id: 'alert-1',
        status: 'ack',
      }),
    };
    const service = createDomainService(appService);

    await service.acknowledge({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      id: 'alert-1',
      permissionId: 'alerts.alerts.write',
      allowedCameraIds: ['camera-1'],
      idempotencyKey: 'mobile-ack-1',
      actorId: 'user-1',
      actorType: 'user',
      actorRole: 'admin',
      requestId: 'request-1',
      sourceIp: '192.0.2.10',
      userAgent: 'Veyviz Mobile/1.0',
      note: 'Reviewed on patrol',
    });

    expect(appService.acknowledgeAlert).toHaveBeenCalledWith(
      'alert-1',
      'tenant-a',
      ['camera-1'],
      {
        idempotencyKey: 'mobile-ack-1',
        actorId: 'user-1',
        actorType: 'user',
        actorRole: 'admin',
        permissionId: 'alerts.alerts.write',
        requestId: 'request-1',
        sourceIp: '192.0.2.10',
        userAgent: 'Veyviz Mobile/1.0',
        note: 'Reviewed on patrol',
      },
    );
  });
});

function createService(model: ReturnType<typeof modelFor>) {
  return new AppService(
    model as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
}

function createDomainService(appService: Record<string, unknown>) {
  return new AlertsDomainService(
    appService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
}

function alertRow(): AlertRow {
  return {
    id: 'alert-1',
    dedupeKey: 'dedupe-1',
    tenantId: 'tenant-a',
    cameraId: 'camera-1',
    cameraName: 'Front Door',
    siteId: 'site-a',
    agentId: 'agent-a',
    ts: 1780000000000,
    type: 'intrusion',
    category: 'security',
    severity: 'high',
    status: 'new',
    payload: { message: 'Door opened' },
  };
}

function acknowledgementInput(idempotencyKey: string) {
  return {
    idempotencyKey,
    actorId: 'user-1',
    actorType: 'user' as const,
    permissionId: 'alerts.alerts.write',
    requestId: 'request-1',
  };
}

function modelFor(row: AlertRow, options: { suppressUpdates?: boolean } = {}) {
  let transitions = 0;
  const matches = (filter: Record<string, any>) =>
    filter.tenantId === row.tenantId &&
    (filter.id === row.id ||
      filter.$or?.some((candidate: Record<string, any>) =>
        candidate.id ? candidate.id === row.id : false,
      ));
  const query = (value: unknown) => ({
    lean: () => ({ exec: async () => value }),
    exec: async () => value,
  });
  return {
    get transitions() {
      return transitions;
    },
    findOne: jest.fn((filter: Record<string, any>) =>
      query(matches(filter) ? row : null),
    ),
    countDocuments: jest.fn(async (filter: Record<string, any>) =>
      filter.tenantId === row.tenantId ? 1 : 0,
    ),
    find: jest.fn((filter: Record<string, any>) => {
      const rows = filter.tenantId === row.tenantId ? [row] : [];
      return {
        sort: () => ({
          skip: () => ({
            limit: () => ({ lean: async () => rows }),
          }),
        }),
      };
    }),
    findOneAndUpdate: jest.fn(
      (
        filter: Record<string, any>,
        update: { $set?: Record<string, unknown> },
      ) => {
        if (
          !options.suppressUpdates &&
          matches(filter) &&
          filter.status === row.status &&
          row.status === 'new'
        ) {
          Object.assign(row, update.$set);
          transitions += 1;
          return query(row);
        }
        return query(null);
      },
    ),
  };
}
