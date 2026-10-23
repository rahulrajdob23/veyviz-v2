import { DEFAULT_ALERT_TYPES } from '@veyviz/shared';
import { AlertTaxonomyMaintenanceService } from './alert-taxonomy-maintenance.service';

describe('AlertTaxonomyMaintenanceService', () => {
  it('delegates load-defaults to the taxonomy service', async () => {
    const service = new AlertTaxonomyMaintenanceService(
      buildAlertTypeModel() as any,
      buildAlertModel([]) as any,
      {
        loadDefaults: jest.fn().mockResolvedValue({ meta: { inserted: 1 } }),
      } as any,
    );

    await service.loadDefaults('tenant-a', 'suspicious');

    expect((service as any).alertTypes.loadDefaults).toHaveBeenCalledWith(
      'tenant-a',
      'suspicious',
    );
  });

  it('backfills taxonomy categories and daily rollups idempotently', async () => {
    const alertTypeRows = [
      {
        id: 'watchlist-match',
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'operational',
        enabled: true,
      },
      {
        id: 'tamper',
        key: 'tamper',
        label: 'Camera tamper',
        category: 'operational',
        enabled: true,
      },
      {
        id: 'custom-alarm',
        key: 'custom_alarm',
        label: 'Custom alarm',
        category: 'operational',
        enabled: true,
      },
    ];
    const alertRows = [
      {
        tenantId: 'tenant-a',
        dedupeKey: 'alert-1',
        cameraId: 'cam-1',
        type: 'watchlist_match',
        category: 'operational',
        ts: Date.UTC(2026, 3, 13, 10, 0, 0),
      },
      {
        tenantId: 'tenant-a',
        dedupeKey: 'alert-2',
        cameraId: 'cam-1',
        type: 'tamper',
        category: 'operational',
        ts: Date.UTC(2026, 3, 13, 11, 0, 0),
      },
      {
        tenantId: 'tenant-a',
        dedupeKey: 'alert-3',
        cameraId: 'cam-2',
        type: 'custom_alarm',
        category: 'operational',
        ts: Date.UTC(2026, 3, 14, 9, 30, 0),
      },
    ];
    const alertTypeModel = buildAlertTypeModel(alertTypeRows);
    const collection = {
      find: jest.fn().mockReturnValue({
        toArray: jest.fn().mockResolvedValue([
          { cameraId: 'cam-1', day: new Date(Date.UTC(2026, 3, 13)) },
          { cameraId: 'cam-2', day: new Date(Date.UTC(2026, 3, 14)) },
        ]),
      }),
      bulkWrite: jest.fn().mockResolvedValue(undefined),
      deleteMany: jest.fn().mockResolvedValue(undefined),
    };
    const alertModel = buildAlertModel(alertRows, collection);
    const service = new AlertTaxonomyMaintenanceService(
      alertTypeModel as any,
      alertModel as any,
      {
        loadDefaults: jest
          .fn()
          .mockResolvedValue({ data: [], meta: { inserted: 2, existing: 0 } }),
      } as any,
    );

    const result = await service.backfillTenant('tenant-a', { dryRun: false });

    expect((service as any).alertTypes.loadDefaults).toHaveBeenCalledWith(
      'tenant-a',
      'all',
    );
    expect((alertTypeModel as any).updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        $or: [{ id: 'watchlist-match' }, { key: 'watchlist_match' }],
      },
      { $set: { category: 'suspicious' } },
    );
    expect((alertModel as any).updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', dedupeKey: 'alert-1' },
      { $set: { category: 'suspicious' } },
    );
    expect(collection.bulkWrite).toHaveBeenCalledTimes(1);
    const bulkOps = collection.bulkWrite.mock.calls[0][0];
    expect(bulkOps).toHaveLength(2);
    expect(bulkOps[0].updateOne.update.$setOnInsert).toBeUndefined();
    expect(bulkOps[0].updateOne.update.$set.byCategory).toEqual(
      expect.objectContaining({
        suspicious: 1,
        operational: 1,
      }),
    );
    const expectedDefaultsLoaded = DEFAULT_ALERT_TYPES.filter(
      (entry) => !alertTypeRows.some((row) => row.key === entry.key),
    ).length;
    expect(result).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        dryRun: false,
        defaultsLoaded: expectedDefaultsLoaded,
        alertTypesUpdated: 1,
        alertsUpdated: 1,
        rollupsUpdated: 2,
        unresolvedAlertTypes: [],
      }),
    );
  });

  it('publishes linked-alert category corrections in the category update transaction', async () => {
    const session = {
      withTransaction: async (operation: () => Promise<unknown>) => operation(),
      endSession: jest.fn(async () => undefined),
    };
    const alert = {
      id: 'detection-1',
      tenantId: 'tenant-a',
      dedupeKey: 'dedupe-1',
      incidentId: 'incident-1',
      cameraId: 'cam-1',
      ts: Date.UTC(2026, 3, 13, 10, 0, 0),
      type: 'watchlist_match',
      category: 'operational',
      severity: 'high',
    };
    const alertTypeModel = buildAlertTypeModel([
      {
        id: 'watchlist-match',
        key: 'watchlist_match',
        category: 'operational',
      },
    ]);
    const updateOne = jest.fn(() => ({
      exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    }));
    const alertModel = {
      find: jest.fn().mockReturnValue({
        sort: jest
          .fn()
          .mockReturnValue({ lean: jest.fn().mockResolvedValue([alert]) }),
      }),
      updateOne,
      db: {
        startSession: jest.fn(async () => session),
        collection: jest.fn().mockReturnValue({
          find: jest
            .fn()
            .mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
          bulkWrite: jest.fn().mockResolvedValue(undefined),
          deleteMany: jest.fn().mockResolvedValue(undefined),
        }),
      },
    };
    const appendInSession = jest.fn(async () => ({ eventId: 'change-1' }));
    const service = new AlertTaxonomyMaintenanceService(
      alertTypeModel as any,
      alertModel as any,
      { loadDefaults: jest.fn().mockResolvedValue({ data: [] }) } as any,
      { appendInSession } as any,
    );

    await service.backfillTenant('tenant-a', { dryRun: false });

    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', dedupeKey: 'dedupe-1' },
      { $set: { category: 'suspicious' } },
      { session },
    );
    expect(appendInSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceEventId: 'detection-1',
        operation: 'correct',
        before: expect.objectContaining({ category: 'operational' }),
        after: expect.objectContaining({ category: 'suspicious' }),
      }),
      session,
    );
  });
});

function buildAlertTypeModel(rows: Record<string, unknown>[] = []) {
  const chain: any = {
    select: jest.fn(() => chain),
    lean: jest.fn().mockResolvedValue(rows),
  };
  const find = jest.fn().mockReturnValue(chain);
  const updateOne = jest.fn().mockResolvedValue({ upsertedCount: 0 });
  return {
    find,
    updateOne,
  };
}

function buildAlertModel(
  rows: Record<string, unknown>[],
  collection?: Record<string, any>,
) {
  const find = jest.fn().mockReturnValue({
    sort: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(rows),
    }),
  });
  return {
    find,
    updateOne: jest.fn().mockResolvedValue(undefined),
    db: {
      collection:
        collection?.find && collection.bulkWrite
          ? jest.fn().mockReturnValue(collection)
          : jest.fn(),
    },
  };
}
