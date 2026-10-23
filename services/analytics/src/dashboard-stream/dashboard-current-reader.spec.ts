import { DashboardHistoryReader } from './dashboard-history-reader';
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';

describe('dashboard area history', () => {
  it('bounds a scoped indexed query and reports truncation', async () => {
    const rows = [
      {
        _id: { toString: () => 'a' },
        perimeterId: 'p',
        cameraId: 'c',
        siteId: 's',
        ts: 1000,
        count: 0,
      },
      {
        _id: { toString: () => 'b' },
        perimeterId: 'p',
        cameraId: 'c',
        siteId: 's',
        ts: 2000,
        count: 2,
      },
    ];
    const cursor = {
      sort: jest.fn(),
      limit: jest.fn(),
      toArray: jest.fn().mockResolvedValue(rows),
    };
    cursor.sort.mockReturnValue(cursor);
    cursor.limit.mockReturnValue(cursor);
    const collection = { createIndex: jest.fn(), find: jest.fn().mockReturnValue(cursor) };
    const connection = { db: { collection: jest.fn().mockReturnValue(collection) } };
    const reader = new DashboardHistoryReader(connection as never);
    await reader.onModuleInit();
    const result = await reader.read({
      tenantId: 't',
      siteId: 's',
      allowedCameraIds: ['c'],
      from: '1970-01-01T00:00:00.000Z',
      to: '1970-01-01T01:00:00.000Z',
      limit: 1,
    });
    expect(collection.createIndex).toHaveBeenCalledWith(
      { tenantId: 1, siteId: 1, aiRuleIntent: 1, objectClass: 1, ts: 1, _id: 1 },
      { name: 'dashboard_area_history_v2' },
    );
    expect(collection.find).toHaveBeenCalledWith(
      {
        tenantId: 't',
        siteId: 's',
        aiRuleIntent: 'count_zone',
        objectClass: 'person',
        cameraId: { $in: ['c'] },
        ts: { $gte: 0, $lt: 3600000 },
      },
      expect.objectContaining({ hint: 'dashboard_area_history_v2' }),
    );
    expect(cursor.limit).toHaveBeenCalledWith(2);
    expect(cursor.sort).toHaveBeenCalledWith({ ts: -1, _id: -1 });
    expect(result).toMatchObject({ truncated: true, points: [{ changeId: 'a', count: 0 }] });
  });
});

const mongoUri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(mongoUri ? describe : describe.skip)('dashboard history index (isolated Mongo)', () => {
  let connection: Connection;
  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(mongoUri!).hostname))
      throw new Error('Loopback test Mongo required');
    connection = await createConnection(mongoUri!, {
      dbName: `dashboard_history_test_${randomUUID().replace(/-/g, '')}`,
    }).asPromise();
  });
  afterAll(async () => {
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
  });
  it('uses the tenant/site/time index for bounded history', async () => {
    const reader = new DashboardHistoryReader(connection);
    await reader.onModuleInit();
    const collection = connection.db!.collection('perimeter_events');
    const demoLobby = {
      tenantId: 't',
      siteId: 's',
      aiRuleIntent: 'count_zone',
      objectClass: 'person',
      aiRuleName: 'Demo Lobby',
      cameraId: 'c',
      perimeterId: 'p',
    };
    await collection.insertMany(
      [0, 3, 0, 1, 0]
        .map((count, index) => ({
          ...demoLobby,
          sourceEventId: `demo-lobby-${index}`,
          ts: 1000 + index * 1000,
          count,
        }))
        .concat([
          { ...demoLobby, objectClass: 'vehicle', sourceEventId: 'vehicle', ts: 2500, count: 99 },
        ]),
    );
    const filter = {
      tenantId: 't',
      siteId: 's',
      aiRuleIntent: 'count_zone',
      objectClass: 'person',
      cameraId: { $in: ['c'] },
      ts: { $gte: 0, $lt: 3600000 },
    };
    const plan = await collection
      .find(filter, { hint: 'dashboard_area_history_v2' })
      .sort({ ts: -1, _id: -1 })
      .limit(2)
      .explain('executionStats');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
    const request = {
      tenantId: 't',
      siteId: 's',
      allowedCameraIds: ['c'],
      from: '1970-01-01T00:00:00.000Z',
      to: '1970-01-01T01:00:00.000Z',
      limit: 2,
    };
    const counts: number[] = [];
    let after: string | undefined;
    do {
      const page = await reader.read({ ...request, ...(after ? { after } : {}) });
      counts.unshift(...page.points.map((point) => point.count));
      after = page.nextCursor ?? undefined;
    } while (after);
    expect(counts).toEqual([0, 3, 0, 1, 0]);
  });
  it('returns the newest 500 of 501 continuous Demo Lobby observations', async () => {
    const reader = new DashboardHistoryReader(connection);
    const collection = connection.db!.collection('perimeter_events');
    await collection.insertMany(
      Array.from({ length: 501 }, (_, index) => ({
        tenantId: 't',
        siteId: 'continuous-site',
        aiRuleIntent: 'count_zone',
        objectClass: 'person',
        aiRuleName: 'Demo Lobby',
        cameraId: 'c',
        perimeterId: 'p',
        sourceEventId: `continuous-${index}`,
        ts: 10_000 + index * 1_000,
        count: index,
      })),
    );
    const request = {
      tenantId: 't',
      siteId: 'continuous-site',
      allowedCameraIds: ['c'],
      from: '1970-01-01T00:00:00.000Z',
      to: '1970-01-01T01:00:00.000Z',
      limit: 500,
    };
    const newest = await reader.read(request);
    expect(newest.truncated).toBe(true);
    expect(newest.points).toHaveLength(500);
    expect(newest.points[0].count).toBe(1);
    expect(newest.points.at(-1)?.count).toBe(500);
    const older = await reader.read({ ...request, after: newest.nextCursor! });
    expect(older).toMatchObject({ truncated: false, nextCursor: null, points: [{ count: 0 }] });
  });
});
