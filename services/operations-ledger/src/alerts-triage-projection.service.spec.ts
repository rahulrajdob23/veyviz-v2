import { createHash } from 'node:crypto';
import { AlertTriageEventSchema, type AlertTriageEvent } from '@veyviz/contracts';
import { AlertsTriageProjectionService } from './alerts-triage-projection.service';
import { OperationsLedgerService } from './operations-ledger.service';

const acknowledged: AlertTriageEvent = {
  tenantId: 'tenant-a', incidentId: 'incident-a', cameraId: 'camera-a',
  transitionId: 'transition-1', triageVersion: 1, triageStatus: 'acknowledged',
  previousTriageStatus: 'new', occurredAt: 1000, actorId: 'operator-a',
};
const resolved: AlertTriageEvent = {
  ...acknowledged, transitionId: 'transition-2', triageVersion: 2,
  triageStatus: 'resolved', previousTriageStatus: 'acknowledged', occurredAt: 2000,
};

function fixture() {
  const rows: Array<Record<string, any>> = [];
  const fenceRows = new Map<string, { _id: string; version: number; purgedAt?: Date }>();
  const sessions: Array<Record<string, jest.Mock>> = [];
  const connection = { model: jest.fn(() => ({ findOne: jest.fn(() => ({ session() { return this; }, maxTimeMS() { return this; }, lean() { return this; }, exec: async () => null })) })), startSession: jest.fn(async () => {
    let active = false;
    let savedRows: Array<Record<string, any>> = [];
    let savedFences = new Map(fenceRows);
    const session = {
      startTransaction: jest.fn(() => {
        active = true;
        savedRows = rows.map(row => ({ ...row }));
        savedFences = new Map([...fenceRows].map(([id, fence]) => [id, { ...fence }]));
      }),
      commitTransaction: jest.fn(async () => { active = false; }),
      abortTransaction: jest.fn(async () => {
        rows.splice(0, rows.length, ...savedRows);
        fenceRows.clear(); savedFences.forEach((fence, id) => fenceRows.set(id, fence));
        active = false;
      }),
      inTransaction: jest.fn(() => active), endSession: jest.fn(async () => undefined),
    };
    sessions.push(session);
    return session;
  }) };
  const matches = (row: Record<string, any>, filter: Record<string, any>) =>
    Object.entries(filter).every(([key, value]) => value && typeof value === 'object'
      ? value.$in.includes(row[key]) : row[key] === value);
  const chain = (read: () => any) => {
    let max = 200, sort = false;
    const query = {
      lean: () => query, readConcern: () => query, session: () => query, maxTimeMS: () => query,
      sort: () => { sort = true; return query; },
      limit: (n: number) => { max = n; return query; },
      exec: jest.fn(async () => {
        const result = read();
        return Array.isArray(result)
          ? (sort ? [...result].sort((a, b) => b.triageVersion - a.triageVersion) : result).slice(0, max)
          : result;
      }),
    };
    return query;
  };
  const model = {
    db: connection,
    findOneAndUpdate: jest.fn((filter, update, _options?: unknown) => chain(() => {
      const existing = rows.find(row => matches(row, filter));
      if (existing) return existing;
      const next = update.$setOnInsert;
      if (rows.some(row => row.tenantId === next.tenantId && row.incidentId === next.incidentId && row.triageVersion === next.triageVersion)) {
        throw Object.assign(new Error('duplicate'), { code: 11000 });
      }
      rows.push(next);
      return next;
    })),
    findOne: jest.fn(filter => chain(() => rows.find(row => matches(row, filter)) ?? null)),
    find: jest.fn(filter => chain(() => rows.filter(row => matches(row, filter)))),
    countDocuments: jest.fn(filter => chain(() => rows.filter(row => matches(row, filter)).length)),
    deleteMany: jest.fn(filter => chain(() => {
      const retained = rows.filter(row => !matches(row, filter));
      const deletedCount = rows.length - retained.length;
      rows.splice(0, rows.length, ...retained);
      return { deletedCount };
    })),
  };
  const fences = {
    db: connection,
    findOneAndUpdate: jest.fn((filter, update, _options?: unknown) => chain(() => {
      const current: { _id: string; version: number; purgedAt?: Date } = fenceRows.get(filter._id) ?? { _id: filter._id, version: 0 };
      const next = { ...current, version: current.version + 1,
        ...(Array.isArray(update) && update[0].$set.purgedAt ? { purgedAt: current.purgedAt ?? update[0].$set.purgedAt.$ifNull[1] } : {}),
      };
      fenceRows.set(filter._id, next);
      return next;
    })),
  };
  const authority = new OperationsLedgerService({} as never);
  const service = new AlertsTriageProjectionService(model as never, fences as never, authority);
  const project = (body: unknown, tenantId = 'tenant-a') => service.project({ tenantId, internalToken: 'test-token', body });
  const list = (extra = {}) => service.list({ tenantId: 'tenant-a', internalToken: 'test-token', permissionId: 'operations.ledger.read', incidentId: 'incident-a', allowedCameraIds: ['camera-a'], ...extra });
  return { rows, model, service, project, list, fences, fenceRows, connection, sessions };
}

describe('Alerts triage durable Ledger projection', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });
  afterEach(() => { process.env = { ...saved }; });

  it('keeps one immutable fact on replay, including truthful missing topology', async () => {
    const f = fixture();
    const receipt = await f.project(acknowledged);
    expect(await f.project(acknowledged)).toEqual(receipt);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0].event).not.toHaveProperty('siteId');
    expect(f.sessions[0].startTransaction).toHaveBeenCalledWith(expect.objectContaining({ writeConcern: { w: 'majority' } }));
    expect(f.model.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ session: f.sessions[0] });
    expect(f.fences.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ session: f.sessions[0] });
  });

  it('derives latest by incident version after reverse delivery, with bounded history and exact count', async () => {
    const f = fixture();
    await f.project(resolved);
    await f.project(acknowledged);
    const response = await f.list({ limit: 1 });
    expect(response.latest).toEqual(resolved);
    expect(response.items).toHaveLength(1);
    expect(response.total).toBe(2);
  });

  it('refuses conflicting retries and a second transition for an existing version', async () => {
    const f = fixture();
    await f.project(acknowledged);
    await expect(f.project({ ...acknowledged, note: 'changed' })).rejects.toBeDefined();
    await expect(f.project({ ...acknowledged, transitionId: 'conflicting' })).rejects.toBeDefined();
    expect(f.rows).toHaveLength(1);
  });

  it('restarts after an initial unique-insert race and reads the existing receipt in the new transaction', async () => {
    const f = fixture();
    const event = AlertTriageEventSchema.parse(acknowledged);
    f.rows.push({ ...event, event, payloadDigest: createHash('sha256').update(JSON.stringify(event)).digest('hex') });
    f.model.findOneAndUpdate.mockReturnValueOnce({ lean: () => ({ exec: async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); } }) } as never);
    await expect(f.project(acknowledged)).resolves.toMatchObject({ accepted: true, transitionId: event.transitionId });
    expect(f.model.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(f.fences.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(f.sessions[0].abortTransaction).toHaveBeenCalled();
  });

  it('enforces internal authentication, tenant envelope and strict event shape before storage', async () => {
    const f = fixture();
    await expect(f.service.project({ tenantId: 'tenant-a', internalToken: 'wrong', body: acknowledged })).rejects.toBeDefined();
    await expect(f.project(acknowledged, 'tenant-b')).rejects.toBeDefined();
    await expect(f.project({ ...acknowledged, unknown: 'value' })).rejects.toBeDefined();
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('requires explicit Ledger permission and camera scope, and excludes foreign tenants/cameras', async () => {
    const f = fixture();
    await f.project(acknowledged);
    await expect(f.list({ allowedCameraIds: undefined })).rejects.toBeDefined();
    await expect(f.list({ permissionId: 'alerts.alerts.read' })).rejects.toBeDefined();
    expect((await f.list({ allowedCameraIds: [] })).items).toEqual([]);
    expect((await f.list({ allowedCameraIds: ['camera-b'] })).total).toBe(0);
    expect((await f.list({ tenantId: 'tenant-b' })).items).toEqual([]);
  });

  it('retains the purge fence, deletes only that tenant and terminally ignores held late events', async () => {
    const f = fixture();
    await f.project(acknowledged);
    await f.project({ ...resolved, tenantId: 'tenant-b' }, 'tenant-b');
    expect(await f.service.purgeTenant('tenant-a')).toBe(1);
    const purgedAt = f.fenceRows.get('tenant-a')!.purgedAt;
    expect(await f.project(resolved)).toMatchObject({ accepted: true, ignored: 'tenant_purged', transitionId: 'transition-2' });
    expect(await f.service.purgeTenant('tenant-a')).toBe(0);
    expect(f.fenceRows.get('tenant-a')!.purgedAt).toEqual(purgedAt);
    expect(f.rows.map(row => row.tenantId)).toEqual(['tenant-b']);
  });

  it('creates a retained fence before any projection and bounds transaction retries', async () => {
    const f = fixture();
    expect(await f.service.purgeTenant('tenant-a')).toBe(0);
    expect(await f.project(acknowledged)).toMatchObject({ ignored: 'tenant_purged' });
    expect(f.rows).toHaveLength(0);
    f.fences.findOneAndUpdate.mockImplementation(() => ({ lean: () => ({ exec: async () => { throw Object.assign(new Error('write conflict'), { code: 112 }); } }) }) as never);
    const before = f.connection.startSession.mock.calls.length;
    await expect(f.project(resolved)).rejects.toThrow('write conflict');
    expect(f.connection.startSession.mock.calls.length - before).toBe(3);
  });

  it('refuses mismatched Mongo connections rather than running without a transaction', async () => {
    const f = fixture();
    Object.assign(f.fences, { db: {} });
    await expect(f.project(acknowledged)).rejects.toThrow('same_mongo_connection');
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
