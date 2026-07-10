import { NotFoundException } from '@nestjs/common';
import { AppService } from './app.service';

describe('AppService alert acknowledge', () => {
  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sets acknowledgement metadata on a tenant-scoped alert', async () => {
    const existing = {
      _id: 'mongo-alert-1',
      id: 'alert-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      type: 'intrusion',
      severity: 'high',
      status: 'new',
    };
    const updated = {
      ...existing,
      status: 'ack',
      acknowledgedAt: 1780000000000,
      acknowledgedBy: 'operator-1',
      acknowledgedByDisplayName: 'operator@example.test',
      acknowledgeNote: 'Seen on mobile',
    };
    const alertModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(chain(existing))
        .mockReturnValueOnce(chain(updated)),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const service = new AppService(
      alertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(Date, 'now').mockReturnValue(1780000000000);

    const result = await service.acknowledge(
      'alert-1',
      'tenant-a',
      {
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
        note: 'Seen on mobile',
        idempotencyKey: 'ack-alert-1',
      },
      ['cam-1'],
    );

    expect(alertModel.updateOne).toHaveBeenCalledWith(
      { _id: 'mongo-alert-1', tenantId: 'tenant-a' },
      {
        $set: {
          status: 'ack',
          acknowledgedAt: 1780000000000,
          acknowledgedBy: 'operator-1',
          acknowledgedByDisplayName: 'operator@example.test',
          acknowledgeNote: 'Seen on mobile',
          acknowledgeIdempotencyKey: 'ack-alert-1',
        },
      },
    );
    expect(result).toEqual({
      id: 'alert-1',
      cameraId: 'cam-1',
      siteId: undefined,
      zoneId: undefined,
      floorId: undefined,
      type: 'intrusion',
      severity: 'high',
      status: 'ack',
      acknowledgedAt: 1780000000000,
      acknowledgedBy: 'operator-1',
      acknowledgedByDisplayName: 'operator@example.test',
      acknowledgeNote: 'Seen on mobile',
    });
  });

  it('returns already acknowledged alerts without mutating again', async () => {
    const alert = {
      _id: 'mongo-alert-1',
      id: 'alert-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      type: 'intrusion',
      severity: 'high',
      status: 'ack',
      acknowledgedAt: 1780000000000,
      acknowledgedBy: 'operator-1',
    };
    const alertModel = {
      findOne: jest.fn().mockReturnValue(chain(alert)),
      updateOne: jest.fn(),
    };
    const service = new AppService(
      alertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.acknowledge(
      'alert-1',
      'tenant-a',
      { idempotencyKey: 'ack-alert-1' },
      ['cam-1'],
    );

    expect(alertModel.updateOne).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'alert-1',
      status: 'ack',
      acknowledgedBy: 'operator-1',
    });
  });

  it('denies acknowledge when the alert camera is outside the allowed scope', async () => {
    const alertModel = {
      findOne: jest.fn().mockReturnValue(
        chain({
          _id: 'mongo-alert-1',
          id: 'alert-1',
          tenantId: 'tenant-a',
          cameraId: 'cam-2',
          type: 'intrusion',
          severity: 'high',
          status: 'new',
        }),
      ),
      updateOne: jest.fn(),
    };
    const service = new AppService(
      alertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.acknowledge(
        'alert-1',
        'tenant-a',
        { idempotencyKey: 'ack-alert-1' },
        ['cam-1'],
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(alertModel.updateOne).not.toHaveBeenCalled();
  });
});

function chain(value: unknown) {
  return {
    lean: () => ({
      exec: jest.fn().mockResolvedValue(value),
    }),
  };
}
