import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import Redis from 'ioredis';
import {
  DASHBOARD_ANALYTICS_EPOCH,
  DASHBOARD_ANALYTICS_READY,
  DASHBOARD_ANALYTICS_STREAM,
  DashboardChangeRelay,
} from '../src/dashboard-stream/dashboard-change-relay';

const mongoUri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const redisUrl = process.env.DASHBOARD_STATS_TEST_REDIS_URL;
const suite = mongoUri && redisUrl ? describe : describe.skip;

suite('committed dashboard feed (isolated Mongo replica set and Redis)', () => {
  const databaseName = `dashboard_feed_test_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection;
  let redis: Redis;
  let relay: DashboardChangeRelay;

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(mongoUri!).hostname))
      throw new Error('Loopback test Mongo required');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(redisUrl!).hostname))
      throw new Error('Loopback test Redis required');
    process.env.REDIS_URL = redisUrl!;
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    connection = await createConnection(mongoUri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    redis = new Redis(redisUrl!);
    await redis.del(DASHBOARD_ANALYTICS_STREAM, DASHBOARD_ANALYTICS_EPOCH, DASHBOARD_ANALYTICS_READY);
    relay = new DashboardChangeRelay(connection);
    await relay.onModuleInit();
    const deadline = Date.now() + 8000;
    while (!(await redis.get(DASHBOARD_ANALYTICS_READY))) {
      if (Date.now() > deadline) throw new Error('Mongo change-stream relay did not become ready');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }, 12000);

  afterAll(async () => {
    if (relay) await relay.onModuleDestroy();
    if (redis) await redis.quit();
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
    delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
  });

  it('streams a continuous test-only Demo Lobby count sequence after Mongo commits', async () => {
    const counts = [0, 2, 1, 4, 0];
    const events = counts.map((count, index) => ({
      tenantId: 'qa-test-tenant',
      siteId: 'demo-lobby',
      cameraId: 'qa-test-camera',
      perimeterId: 'mock-count-area',
      sourceEventId: `qa-demo-lobby-${index}`,
      ts: Date.parse('2026-09-25T00:00:00.000Z') + index * 1000,
      aiRuleIntent: 'count_zone',
      objectClass: 'person',
      count,
    }));
    await connection.db!.collection('perimeter_events').insertMany(events, { ordered: true });

    const deadline = Date.now() + 8000;
    let rows: Array<[string, string[]]> = [];
    while (rows.length < counts.length) {
      rows = await redis.xrevrange(DASHBOARD_ANALYTICS_STREAM, '+', '-', 'COUNT', 20) as Array<[string, string[]]>;
      const ids = new Set(rows.map(([, fields]) => fields[fields.indexOf('sourceEventId') + 1]));
      if (counts.every((_, index) => ids.has(`qa-demo-lobby-${index}`))) break;
      if (Date.now() > deadline) throw new Error('Committed Demo Lobby measurements did not reach Redis');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const byEvent = new Map(rows.map(([, fields]) => {
      const pairs = Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, index) => [fields[index * 2], fields[index * 2 + 1]]));
      return [pairs.sourceEventId, pairs];
    }));
    expect(counts.map((_, index) => byEvent.get(`qa-demo-lobby-${index}`))).toEqual(
      counts.map((_, index) => expect.objectContaining({
        tenantId: 'qa-test-tenant',
        siteId: 'demo-lobby',
        cameraId: 'qa-test-camera',
        perimeterId: 'mock-count-area',
        observedAt: new Date(Date.parse('2026-09-25T00:00:00.000Z') + index * 1000).toISOString(),
      })),
    );
  }, 12000);
});
