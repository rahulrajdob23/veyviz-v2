import { DashboardHistoryReader } from './dashboard-history-reader';
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, mongo } from 'mongoose';
import {MeasurementV2Service} from '../services/measurement-v2.service';
import {MeasurementHistorySchema} from '../models/measurement-v2.model';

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
      toArray: jest.fn().mockResolvedValue([...rows].reverse()),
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
    expect(result).toMatchObject({ truncated: true, points: [{ changeId: 'b', count: 2 }] });
  });
  it('uses the owner history reader and refuses missing-site, foreign-site and foreign-camera rows',async()=>{
    const cursor={sort:jest.fn().mockReturnThis(),limit:jest.fn().mockReturnThis(),toArray:jest.fn().mockResolvedValue([])};
    const id='000000000000000000000001';
    const own={historyId:id,id:'measurement-v2:c:binding',registryId:'c',siteId:'s',measurementKind:'occupancy',objectClass:'person',occurredAt:1000,value:0,eventId:'zero'};
    const measurements={readAnalyticsHistory:jest.fn(async function*(){yield* [own,{...own,siteId:undefined},{...own,siteId:'foreign'},{...own,registryId:'foreign'},{...own,objectClass:'vehicle'}];})};
    const reader=new DashboardHistoryReader({db:{collection:()=>({find:()=>cursor})}} as never,measurements as never);
    const result=await reader.read({tenantId:'t',siteId:'s',allowedCameraIds:['c'],from:'1970-01-01T00:00:00.000Z',to:'1970-01-01T01:00:00.000Z',limit:5});
    expect(result.points).toEqual([expect.objectContaining({changeId:`measurement-v2:${id}`,perimeterId:own.id,cameraId:'c',siteId:'s',count:0,sourceEventId:'zero'})]);
    expect(measurements.readAnalyticsHistory).toHaveBeenCalledWith('t',['c'],0,3599999,undefined,{siteId:'s',limit:6});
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
    connection.model('MeasurementHistory',MeasurementHistorySchema);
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
  it('pages committed canonical zero and legacy history without collisions or cross-site reassignment',async()=>{
    const reader=new DashboardHistoryReader(connection,new MeasurementV2Service(connection));
    await reader.onModuleInit();
    const id=new mongo.ObjectId('000000000000000000000001');
    const hash=`sha256:${'a'.repeat(64)}`;
    const owned={_id:id,tenantId:'t',siteId:'canonical-site',registryId:'c',geometryId:'geometry',measurementKind:'occupancy',measurementBindingId:'binding',bindingRevisionId:'original-revision',bindingHash:hash,calibrationVersion:2,projectionSeq:3,eventId:'canonical-zero',occurredAt:123000,observation:{geometryId:'geometry',measurementKind:'occupancy',measurementBindingId:'binding',bindingRevisionId:'original-revision',bindingHash:hash,objectClass:'person',occupancy:0}};
    await connection.db!.collection('measurement_history').insertMany([owned,
      {...owned,_id:new mongo.ObjectId(),occurredAt:122000,eventId:'older',observation:{...owned.observation,occupancy:2}},
      {...owned,_id:new mongo.ObjectId(),siteId:'foreign',eventId:'foreign-site',occurredAt:124000},
      {...owned,_id:new mongo.ObjectId(),tenantId:'foreign',eventId:'foreign-tenant',occurredAt:124000},
      {...owned,_id:new mongo.ObjectId(),siteId:undefined,eventId:'old-site-unknown',occurredAt:124000},
    ]);
    await connection.db!.collection('perimeter_events').insertOne({_id:id,tenantId:'t',siteId:'canonical-site',cameraId:'c',perimeterId:'legacy-area',aiRuleIntent:'count_zone',objectClass:'person',ts:123000,count:3});
    const request={tenantId:'t',siteId:'canonical-site',allowedCameraIds:['c'],from:'1970-01-01T00:00:00.000Z',to:'1970-01-01T01:00:00.000Z',limit:1};
    const first=await reader.read(request);
    expect(first.points).toEqual([expect.objectContaining({changeId:`measurement-v2:${id}`,perimeterId:'measurement-v2:c:binding',count:0,calibrationVersion:2})]);
    expect(first.truncated).toBe(true);
    const second=await reader.read({...request,after:first.nextCursor!});
    expect(second.points).toEqual([expect.objectContaining({changeId:id.toHexString(),count:3})]);
    const third=await reader.read({...request,after:second.nextCursor!});
    expect(third).toMatchObject({truncated:false,nextCursor:null,points:[{count:2}]});
  });
});
