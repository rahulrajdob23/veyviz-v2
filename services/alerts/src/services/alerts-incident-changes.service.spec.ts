import { AlertsIncidentChangesService } from './alerts-incident-changes.service';

function chain<T>(value: T) {
  const query: any = {
    session: jest.fn(() => query),
    lean: jest.fn(() => query),
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    exec: jest.fn(async () => value),
  };
  return query;
}

it('gives a later identical correction a new revision after the state cycles', async () => {
  const events: Array<Record<string, unknown>> = [];
  let revision = 0;
  const eventModel = {
    create: jest.fn(async (rows: Array<Record<string, unknown>>) => {
      const row = { ...rows[0] };
      events.push(row);
      return [{ toObject: () => row }];
    }),
  } as any;
  const cursorModel = {
    findOneAndUpdate: jest.fn(() => {
      revision += 1;
      return chain({ revision });
    }),
  } as any;
  const service = new AlertsIncidentChangesService(
    eventModel,
    cursorModel,
    {} as any,
  );
  const facts = (incidentId: string) => ({
    sourceEventId: 'detection-1',
    incidentId,
    occurredAt: 10,
    cameraId: 'camera-1',
    type: 'queue',
    severity: 'high',
  });
  const input = {
    tenantId: 'tenant-a',
    sourceEventId: 'detection-1',
    operation: 'reassign' as const,
  };

  await service.appendInSession(
    { ...input, before: facts('incident-a'), after: facts('incident-b') },
    {} as any,
  );
  await service.appendInSession(
    { ...input, before: facts('incident-b'), after: facts('incident-a') },
    {} as any,
  );
  await service.appendInSession(
    { ...input, before: facts('incident-a'), after: facts('incident-b') },
    {} as any,
  );

  expect(events.map((event) => event.revision)).toEqual([1, 2, 3]);
  expect(new Set(events.map((event) => event.eventId)).size).toBe(3);
  expect(revision).toBe(3);
});

it('reuses the rolled-back revision identity when Mongo retries a transaction', async () => {
  const ids: string[] = [];
  let attempts = 0;
  const eventModel = {
    create: jest.fn(async (rows: Array<Record<string, unknown>>) => {
      const row = { ...rows[0] };
      ids.push(String(row.eventId));
      attempts += 1;
      if (attempts === 1) throw new Error('transient transaction retry');
      return [{ toObject: () => row }];
    }),
  } as any;
  const cursorModel = {
    findOneAndUpdate: jest.fn(() => chain({ revision: 1 })),
  } as any;
  const service = new AlertsIncidentChangesService(
    eventModel,
    cursorModel,
    {} as any,
  );
  const input = {
    tenantId: 'tenant-a',
    sourceEventId: 'detection-1',
    operation: 'create' as const,
    before: null,
    after: {
      sourceEventId: 'detection-1',
      incidentId: 'incident-1',
      occurredAt: 10,
      cameraId: 'camera-1',
      type: 'queue',
      severity: 'high',
    },
  };

  await expect(service.appendInSession(input, {} as any)).rejects.toThrow(
    'transient transaction retry',
  );
  await service.appendInSession(input, {} as any);

  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
});

it('fails closed when the revision cursor has a missing journal row', async () => {
  const cursorModel = { findOne: jest.fn(() => chain({ revision: 2 })) } as any;
  const eventModel = {
    find: jest.fn(() => chain([{ revision: 1, eventId: 'one' }])),
  } as any;
  const service = new AlertsIncidentChangesService(
    eventModel,
    cursorModel,
    {} as any,
  );

  await expect(service.readPage('tenant-a', 0, 10)).resolves.toMatchObject({
    events: [],
    nextCursor: 0,
    highWatermark: 2,
    resetRequired: true,
  });
});

it('pins snapshot facts and their change cursor in one Mongo snapshot transaction', async () => {
  const session = {
    withTransaction: jest.fn(async (operation: () => Promise<unknown>, _options?: unknown) =>
      operation(),
    ),
    endSession: jest.fn(async () => undefined),
  };
  const rows = [
    {
      id: 'detection-1',
      _id: { toString: () => 'mongo-1' },
      incidentId: 'incident-1',
      ts: 10,
      cameraId: 'camera-1',
      siteId: 'site-1',
      floorId: 'floor-1',
      floorName: 'Ground',
      zoneId: 'zone-1',
      zoneName: 'Entry',
      type: 'queue',
      category: 'people',
      severity: 'high',
    },
  ];
  const cursorQuery = chain({ revision: 7 });
  const countQueries: any[] = [];
  const alertQuery: any = {
    select: jest.fn(() => alertQuery),
    sort: jest.fn(() => alertQuery),
    session: jest.fn(() => alertQuery),
    lean: jest.fn(() => alertQuery),
    cursor: jest.fn(() => ({
      async *[Symbol.asyncIterator]() {
        yield* rows;
      },
    })),
  };
  const cursorModel = { findOne: jest.fn(() => cursorQuery) } as any;
  const alertModel = {
    db: { startSession: jest.fn(async () => session) },
    countDocuments: jest
      .fn()
      .mockImplementationOnce(() => {
        const query = chain(1);
        countQueries.push(query);
        return query;
      })
      .mockImplementationOnce(() => {
        const query = chain(1);
        countQueries.push(query);
        return query;
      })
      .mockImplementationOnce(() => {
        const query = chain(0);
        countQueries.push(query);
        return query;
      }),
    find: jest.fn(() => alertQuery),
  } as any;
  const service = new AlertsIncidentChangesService(
    {} as any,
    cursorModel,
    alertModel,
  );

  const snapshot = await service.readSnapshot('tenant-a');

  expect(session.withTransaction.mock.calls[0][1]).toMatchObject({
    readConcern: { level: 'snapshot' },
    readPreference: 'primary',
  });
  expect(cursorQuery.session).toHaveBeenCalledWith(session);
  expect(
    countQueries.every((query) => query.session.mock.calls[0][0] === session),
  ).toBe(true);
  expect(alertQuery.session).toHaveBeenCalledWith(session);
  expect(alertQuery.select).toHaveBeenCalledWith({
    _id:1,id:1,incidentId:1,ts:1,cameraId:1,siteId:1,floorId:1,floorName:1,
    zoneId:1,zoneName:1,type:1,category:1,severity:1,
  });
  expect(snapshot).toMatchObject({
    tenantId: 'tenant-a',
    throughRevision: 7,
    detections: [
      {
        sourceEventId: 'detection-1',
        incidentId: 'incident-1',
        occurredAt: 10,
        cameraId: 'camera-1',
        siteId: 'site-1',
        floorId: 'floor-1',
        floorName: 'Ground',
        zoneId: 'zone-1',
        zoneName: 'Entry',
        type: 'queue',
        category: 'people',
        severity: 'high',
      },
    ],
    baselineComplete: true,
    overflow: false,
    resetRequired: false,
  });
  expect(session.endSession).toHaveBeenCalled();
});

it('reads snapshots larger than the former cap in bounded cursor batches', async () => {
  const session = {
    withTransaction: jest.fn(async (operation: () => Promise<unknown>) =>
      operation(),
    ),
    endSession: jest.fn(async () => undefined),
  };
  const cursorModel = { findOne: jest.fn(() => chain({ revision: 0 })) } as any;
  const rows = Array.from({ length: 5_001 }, (_, index) => ({
    id: `detection-${index}`,
    _id: { toString: () => `mongo-${index}` },
    incidentId: 'incident-1',
    ts: index,
    cameraId: 'camera-1',
    type: 'queue',
    severity: 'high',
  }));
  const alertQuery: any = {
    select: jest.fn(() => alertQuery),
    sort: jest.fn(() => alertQuery),
    session: jest.fn(() => alertQuery),
    lean: jest.fn(() => alertQuery),
    cursor: jest.fn(({ batchSize }: { batchSize: number }) => {
      expect(batchSize).toBeGreaterThan(0);
      return {
        async *[Symbol.asyncIterator]() {
          yield* rows;
        },
      };
    }),
  };
  const alertModel = {
    db: { startSession: jest.fn(async () => session) },
    countDocuments: jest
      .fn()
      .mockImplementationOnce(() => chain(5_001))
      .mockImplementationOnce(() => chain(5_001))
      .mockImplementationOnce(() => chain(0)),
    find: jest.fn(() => alertQuery),
  } as any;
  const service = new AlertsIncidentChangesService(
    {} as any,
    cursorModel,
    alertModel,
  );

  await expect(service.readSnapshot('tenant-a')).resolves.toMatchObject({
    totalAlerts: 5_001,
    baselineComplete: true,
    overflow: false,
    resetRequired: false,
    detections: expect.arrayContaining([
      expect.objectContaining({ sourceEventId: 'detection-0' }),
      expect.objectContaining({ sourceEventId: 'detection-5000' }),
    ]),
  });
  expect(alertQuery.cursor).toHaveBeenCalledTimes(1);
});
