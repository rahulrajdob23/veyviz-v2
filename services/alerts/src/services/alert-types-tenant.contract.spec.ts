// Unit-only session seam; real Mongo catalog contention is covered separately.
jest.mock('../notification-decisions/alert-type-catalog-fence',()=>({withAlertTypeCatalogMutation:async (_db:unknown,_tenant:string,work:(session:unknown)=>Promise<unknown>)=>work({fixtureSession:true})}));
import { DEFAULT_ALERT_TYPES } from '@veyviz/shared';
import { AlertTypesService } from './alert-types.service';

describe('Alert types persistence tenant contract', () => {
  it('persists tenantId on create', async () => {
    const createdDocs: Record<string, unknown>[] = [];
    const model = buildMockModel({ createdDocs });
    const service = new AlertTypesService(model as any);

    await service.create(
      {
        key: 'intrusion',
        label: 'Intrusion',
        category: 'operational',
      },
      'tenant-a',
    );

    expect(createdDocs).toHaveLength(1);
    expect(createdDocs[0]).toEqual(
      expect.objectContaining({
        key: 'intrusion',
        tenantId: 'tenant-a',
      }),
    );
  });

  it('applies tenant-scoped query filters for update/delete writes', async () => {
    const model = buildMockModel();
    const existing = { _id: '000000000000000000000001', tenantId: 'tenant-a', key: 'intrusion' };
    model.findOne.mockReturnValue({ lean: () => ({ exec: async () => existing }) });
    const taxonomy = { mutate: jest.fn().mockResolvedValue({ deleted: true }) };
    const service = new AlertTypesService(model as any, taxonomy as any);

    await service.update('type-1', { label: 'Updated' }, 'tenant-a');
    await service.delete('type-1', 'tenant-a');

    expect((model as any).findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        $or: [{ id: 'type-1' }, { key: 'type-1' }],
      },
      { $set: { label: 'Updated' } },
      { new: true, session: {fixtureSession:true} },
    );
    expect((model as any).findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      $or: [{ id: 'type-1' }, { key: 'type-1' }],
    });
    expect(taxonomy.mutate).toHaveBeenCalledWith('tenant-a', existing, 'delete');
    expect(model.findOneAndDelete).not.toHaveBeenCalled();
  });

  it('loads defaults explicitly and scopes list reads to the tenant', async () => {
    const find = jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            id: 'tenant-a-type',
            key: 'intrusion',
            label: 'Tenant intrusion',
            category: 'operational',
            enabled: true,
          },
        ]),
      }),
    });
    const model = buildMockModel({ find });
    const service = new AlertTypesService(model as any);

    await service.loadDefaults('tenant-a', 'operational');
    const result = await service.list('tenant-a');

    expect((model as any).updateOne).toHaveBeenCalledTimes(
      DEFAULT_ALERT_TYPES.filter((entry) => entry.category === 'operational')
        .length,
    );
    for (const [query, update] of (model as any).updateOne.mock.calls) {
      expect(query).toEqual(
        expect.objectContaining({
          tenantId: 'tenant-a',
          key: expect.any(String),
        }),
      );
      expect(update).toEqual(
        expect.objectContaining({
          $setOnInsert: expect.not.objectContaining({
            tenantId: expect.anything(),
            key: expect.anything(),
          }),
        }),
      );
    }
    expect(find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(result).toEqual([
      expect.objectContaining({
        id: 'tenant-a-type',
        key: 'intrusion',
      }),
    ]);
  });

  it('ships AI rule threshold alert defaults with customer-tunable categories', () => {
    expect(DEFAULT_ALERT_TYPES).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'ai_rule_queue_threshold',
          category: 'operational',
          defaultSeverity: 'medium',
          enabled: true,
          isDefault: true,
        }),
        expect.objectContaining({
          key: 'ai_rule_dwell_threshold',
          category: 'operational',
          defaultSeverity: 'medium',
          enabled: true,
          isDefault: true,
        }),
        expect.objectContaining({
          key: 'ai_rule_restricted_presence',
          category: 'suspicious',
          defaultSeverity: 'high',
          enabled: true,
          isDefault: true,
        }),
      ]),
    );
  });

  it('ships watchlist and LPR alert defaults for automatic backfill', () => {
    expect(DEFAULT_ALERT_TYPES).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'watchlist_match',
          category: 'suspicious',
          defaultSeverity: 'high',
          enabled: true,
          isDefault: true,
        }),
        expect.objectContaining({
          key: 'lpr_monitored_vehicle',
          category: 'operational',
          defaultSeverity: 'medium',
          enabled: true,
          isDefault: true,
        }),
        expect.objectContaining({
          key: 'lpr_restricted_vehicle',
          category: 'suspicious',
          defaultSeverity: 'high',
          enabled: true,
          isDefault: true,
        }),
      ]),
    );
  });

  it('allows critical severity as a Hub-owned default severity', () => {
    const service = new AlertTypesService(buildMockModel() as any);

    expect(service.resolveSeverity(undefined, undefined, {}, 'critical')).toBe(
      'critical',
    );
  });

  it('keeps resolve reads tenant-scoped without seeding defaults', async () => {
    const find = jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue([
        {
          id: 'tenant-a-type',
          key: 'intrusion',
          label: 'Tenant intrusion',
          category: 'operational',
          enabled: true,
        },
      ]),
    });
    const model = buildMockModel({ find });
    const service = new AlertTypesService(model as any);

    const result = await service.resolve('tenant-a', 'intrusion', {
      cameraId: 'camera-1',
    });

    expect((model as any).updateOne).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      key: 'intrusion',
      enabled: { $ne: false },
    });
    expect(result).toEqual(
      expect.objectContaining({
        id: 'tenant-a-type',
        key: 'intrusion',
      }),
    );
  });
});

function buildMockModel({
  createdDocs = [],
  find,
}: {
  createdDocs?: Record<string, unknown>[];
  find?: jest.Mock;
} = {}) {
  const findOneAndUpdate = jest.fn().mockReturnValue({
    lean: jest.fn().mockReturnValue({exec:jest.fn().mockResolvedValue({
      id: 'type-1',
      key: 'intrusion',
      label: 'Intrusion',
      category: 'operational',
      enabled: true,
    })}),
  });
  const findOneAndDelete = jest.fn().mockResolvedValue({
    id: 'type-1',
  });

  const MockModel: any = function MockModel(this: any, doc: any) {
    createdDocs.push(doc);
    this.save = jest.fn().mockResolvedValue(undefined);
    this.toObject = () => doc;
  };

  MockModel.findOneAndUpdate = findOneAndUpdate;
  MockModel.findOneAndDelete = findOneAndDelete;
  MockModel.findOne = jest.fn().mockReturnValue({
    lean: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    }),
  });
  MockModel.updateOne = jest.fn().mockReturnValue({exec:jest.fn().mockResolvedValue({ upsertedCount: 1 })});
  MockModel.find =
    find ??
    jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
      lean: jest.fn().mockResolvedValue([]),
    });

  return MockModel;
}
