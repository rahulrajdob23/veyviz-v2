import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { AnalyticsService } from './analytics.service';
import { PerimeterSchema, type PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventSchema } from '../models/perimeter-event.model';
import { MongoDirectAreaFactOwner } from '../operator-facts/operator-fact-mongo-owner';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const suite = uri ? describe : describe.skip;
suite('direct measurement projection (isolated actual Mongo)', () => {
  const databaseName = `measurement_projection_test_${randomUUID().replace(/-/g, '')}`;
  let connection: Connection;
  let service: AnalyticsService;
  let perimeter: Model<PerimeterEntity>;
  const camera = {
    id: 'camera-a',
    cameraId: 'device-a',
    tenantId: 'tenant-a',
    siteId: 'site-a',
    agentId: 'agent-a',
    name: 'Camera',
  };
  const event = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    agentId: 'agent-a',
    registryId: 'camera-a',
    cameraId: 'device-a',
    calibrationVersion: 4,
    topologyCursor: 'cursor-4',
    geometryId: 'geometry-a',
    ruleId: 'rule-a',
    criteriaRevisionId: 'criteria-1',
    criteriaHash: 'sha256:' + 'a'.repeat(64),
    eventId: 'latest',
    occurredAt: '2026-09-21T11:00:00.000Z',
    sourceStreamName: 'ai:count',
    sourceMessageId: 'message-a',
    kind: 'count_data',
    intent: 'count_zone',
    occupancy: 7,
    subjectCount: 7,
    objectClass: 'person',
  };
  const criteria = { enabled: false, contributesToAnalytics: false, contributesToOccupancy: false };
  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri!).hostname))
      throw new Error('Loopback test Mongo required');
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    }).asPromise();
    perimeter = connection.model('MeasurementPerimeter', PerimeterSchema);
    const history = connection.model('MeasurementHistory', PerimeterEventSchema);
    await Promise.all([perimeter.init(), history.init()]);
    service = Object.assign(Object.create(AnalyticsService.prototype), {
      perimeterModel: perimeter,
      eventModel: history,
      analyticsConnection: connection,
      cameraModel: { findOne: () => ({ lean: async () => camera }) },
      realtimeWs: { broadcast: jest.fn() },
    });
  });
  afterAll(async () => {
    if (connection) {
      await connection.dropDatabase();
      await connection.close();
    }
  });
  it('rolls back the history insert when the current projection fails', async () => {
    const write = jest
      .spyOn(perimeter, 'findOneAndUpdate')
      .mockRejectedValueOnce(new Error('projection failed'));
    await expect(
      service.ingestAiRuleMeasurement('tenant-a', { ...event, eventId: 'failed' }, criteria),
    ).rejects.toThrow('projection failed');
    write.mockRestore();
    expect(await connection.db!.collection('perimeter_events').countDocuments()).toBe(0);
    expect(await perimeter.countDocuments()).toBe(0);
  });
  it('keeps the newest applied-class reading, preserves history, and quarantines conflicts', async () => {
    await service.ingestAiRuleMeasurement('tenant-a', event, criteria);
    await service.ingestAiRuleMeasurement(
      'tenant-a',
      {
        ...event,
        eventId: 'late',
        occurredAt: '2026-09-21T10:59:00.000Z',
        occupancy: 2,
        subjectCount: 2,
      },
      criteria,
    );
    expect(await perimeter.findOne({ objectClass: 'person' }).lean()).toMatchObject({
      latestCount: 7,
      lastUpdated: Date.parse(event.occurredAt),
      siteId: 'site-a',
    });
    await service.ingestAiRuleMeasurement('tenant-a', { ...event, ruleId: 'rule-b' }, criteria);
    expect(await connection.db!.collection('perimeter_events').countDocuments()).toBe(2);
    await expect(
      service.ingestAiRuleMeasurement('tenant-a', { ...event, occupancy: 99 }, criteria),
    ).rejects.toMatchObject({ status: 409, message: 'AI measurement replay conflicts with the original observation' });
    await service.ingestAiRuleMeasurement(
      'tenant-a',
      { ...event, eventId: 'vehicle', objectClass: 'vehicle', occupancy: 3, subjectCount: 3 },
      criteria,
    );
    expect(await perimeter.countDocuments()).toBe(2);
    await service.ingestAiRuleMeasurement(
      'tenant-a',
      {
        ...event,
        eventId: 'other-version',
        calibrationVersion: 5,
        occupancy: 11,
        subjectCount: 11,
      },
      criteria,
    );
    expect(await perimeter.countDocuments()).toBe(3);
    await service.ingestAiRuleMeasurement(
      'tenant-a',
      { ...event, eventId: 'conflicting-observation', occupancy: 8, subjectCount: 8 },
      criteria,
    );
    expect(
      await perimeter.findOne({ objectClass: 'person', calibrationVersion: 4 }).lean(),
    ).toMatchObject({ observationConflict: true });
    await service.ingestAiRuleMeasurement(
      'tenant-a',
      {
        ...event,
        eventId: 'fresh',
        occurredAt: '2026-09-21T11:01:00.000Z',
        occupancy: 9,
        subjectCount: 9,
      },
      criteria,
    );
    expect(
      await perimeter.findOne({ objectClass: 'person', calibrationVersion: 4 }).lean(),
    ).toMatchObject({ latestCount: 9, observationConflict: false });
    const direct = MongoDirectAreaFactOwner.fromConnection(connection, databaseName, 3000);
    expect(
      await direct.direct.read({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'camera-a',
        areaId: 'geometry-a',
        calibrationId: 'geometry-a',
        calibrationVersion: 4,
      }),
    ).toMatchObject({ value: 9, quality: 'good', calibrationVersion: 4 });
    expect(
      await direct.direct.read({
        tenantId: 'tenant-a',
        siteId: 'reassigned-site',
        cameraId: 'camera-a',
        areaId: 'geometry-a',
        calibrationId: 'geometry-a',
        calibrationVersion: 4,
      }),
    ).toBeNull();
  });
  it('keeps Demo Lobby zero and nonzero observations in history while current stays absolute', async () => {
    const counts = [0, 3, 2, 0, 1, 4, 0, 2, 5, 1, 3, 0];
    for (const [index, occupancy] of counts.entries()) {
      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          ...event,
          geometryId: 'demo-lobby-area',
          ruleId: 'Demo Lobby',
          eventId: `demo-lobby-${index}`,
          occurredAt: new Date(Date.parse('2026-09-22T11:00:00.000Z') + index * 1000).toISOString(),
          occupancy,
          subjectCount: occupancy,
        },
        criteria,
      );
    }
    expect(
      await perimeter.findOne({ id: 'ai:camera-a:demo-lobby-area:4:person:count_zone' }).lean(),
    ).toMatchObject({ latestCount: 0, label: 'count zone Demo Lobby' });
    const rows = await connection
      .db!.collection('perimeter_events')
      .find({ tenantId: 'tenant-a', polygonId: 'demo-lobby-area', aiRuleIntent: 'count_zone' })
      .sort({ ts: 1 })
      .toArray();
    expect(rows.map((row) => row.count)).toEqual(counts);
  });
});
