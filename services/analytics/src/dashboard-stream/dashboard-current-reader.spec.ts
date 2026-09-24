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
      { tenantId: 1, siteId: 1, aiRuleIntent: 1, ts: 1, _id: 1 },
      { name: 'dashboard_area_history_v1' },
    );
    expect(collection.find).toHaveBeenCalledWith(
      {
        tenantId: 't',
        siteId: 's',
        aiRuleIntent: 'count_zone',
        cameraId: { $in: ['c'] },
        ts: { $gte: 0, $lt: 3600000 },
      },
      expect.objectContaining({ hint: 'dashboard_area_history_v1' }),
    );
    expect(cursor.limit).toHaveBeenCalledWith(2);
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
    await collection.insertOne({
      tenantId: 't',
      siteId: 's',
      aiRuleIntent: 'count_zone',
      cameraId: 'c',
      perimeterId: 'p',
      sourceEventId: 'e',
      ts: 1000,
      count: 0,
    });
    const filter = {
      tenantId: 't',
      siteId: 's',
      aiRuleIntent: 'count_zone',
      cameraId: { $in: ['c'] },
      ts: { $gte: 0, $lt: 3600000 },
    };
    const plan = await collection
      .find(filter, { hint: 'dashboard_area_history_v1' })
      .sort({ ts: 1, _id: 1 })
      .limit(2)
      .explain('executionStats');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
    expect(
      (
        await reader.read({
          tenantId: 't',
          siteId: 's',
          allowedCameraIds: ['c'],
          from: '1970-01-01T00:00:00.000Z',
          to: '1970-01-01T01:00:00.000Z',
          limit: 1,
        })
      ).points,
    ).toMatchObject([{ count: 0, changeId: expect.any(String) }]);
  });
});
