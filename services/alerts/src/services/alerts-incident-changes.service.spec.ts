import { AlertsIncidentChangesService, alertIncidentDetectionFacts } from './alerts-incident-changes.service';
import { Types } from 'mongoose';

it.each([{ testReplay: true }, { payload: { testContext: { kind: 'replay' } } }, { payload: { title: 'TEST REPLAY — recorded validation' } }])('preserves replay on immutable detection facts %j without changing identity/time', (provenance) => {
  const base = { id: 'source-a', incidentId: 'incident-a', ts: 123, cameraId: 'camera-a', type: 'intrusion', severity: 'high' };
  expect(alertIncidentDetectionFacts({ ...base, ...provenance }, base.id)).toEqual({ sourceEventId: 'source-a', incidentId: 'incident-a',
    occurredAt: 123, cameraId: 'camera-a', type: 'intrusion', severity: 'high', testReplay: true });
  expect(alertIncidentDetectionFacts(base, base.id)).not.toHaveProperty('testReplay');
});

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

function historyOwner() {
  let cursor: any = null;
  const changes: any[] = [], alerts: any[] = [];
  const session: any = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn(async () => undefined) };
  const stream = (rows: any[]) => Object.assign(chain(rows), { select: function () { return this; },
    cursor: () => ({ async *[Symbol.asyncIterator]() { yield* rows; } }) });
  const cursorModel: any = {
    findOne: jest.fn(() => chain(cursor)),
    create: jest.fn(async ([value]) => { cursor = value; return [value]; }),
    findOneAndUpdate: () => { cursor.revision++; return chain(cursor); },
    updateOne: jest.fn((_filter, update) => { Object.assign(cursor, update.$set); return chain({}); }),
  };
  const eventModel: any = { countDocuments: () => chain(changes.length), find: jest.fn(() => stream(changes)),
    create: async ([value]: any[]) => { changes.push(value); return [{ toObject: () => value }]; } };
  const alertModel: any = { db: { startSession: async () => session },
    countDocuments: jest.fn((filter: any) => chain(filter.$nor ? 0 : alerts.length)), find: jest.fn(() => stream(alerts)),
    aggregate: jest.fn((pipeline: any[]) => {
      const match = pipeline[0].$match, days = new Map<number, number>();
      for (const row of alerts) {
        if (row.siteId !== match.siteId || !match.cameraId.$in.includes(row.cameraId) ||
            typeof row.ts !== 'number' || row.ts < match.ts.$gte || row.ts >= match.ts.$lt) continue;
        const from = Math.floor(row.ts / 86400000) * 86400000;
        days.set(from, (days.get(from) ?? 0) + 1);
      }
      return chain([...days].sort(([a], [b]) => a - b).map(([from, detectionCount]) => ({ from, to: from + 86400000, detectionCount })));
    }) };
  const service = new AlertsIncidentChangesService(eventModel, cursorModel, alertModel);
  return { service, session, cursorModel, alertModel, eventModel, changes, alerts, setCursor: (value: any) => { cursor = value; } };
}

const historyRequest = { tenantId: 'tenant-a', siteId: 'site', cameraIds: ['cam'], timezone: 'UTC',
  from: Date.parse('2026-07-09T00:00:00Z'), to: Date.parse('2026-10-01T00:00:00Z'), expectedRevision: 0 };
function certifiedHistoryOwner() {
  const owner = historyOwner();
  owner.setCursor({ revision: 0, historyCheckpointId: 'checkpoint', historyVerifiedFrom: new Date('2026-01-01T00:00:00Z'),
    historyRetentionFloor: new Date('2026-01-01T00:00:00Z'), historyValid: true });
  return owner;
}
async function createHistoryDetection(owner: ReturnType<typeof historyOwner>, id: string, overrides = {}) {
  const facts = { sourceEventId: id, incidentId: `incident-${id}`, occurredAt: historyRequest.from + 1000,
    cameraId: 'cam', siteId: 'site', type: 'queue', severity: 'high', ...overrides };
  await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: id, operation: 'create', before: null, after: facts }, owner.session);
  owner.alerts.push({ id, incidentId: facts.incidentId, ts: facts.occurredAt, cameraId: facts.cameraId,
    siteId: facts.siteId, type: facts.type, severity: facts.severity });
  return facts;
}

it('returns scoped daily totals beyond the general snapshot row limit using one owner transaction', async () => {
  const owner = certifiedHistoryOwner();
  for (let index = 0; index < 10001; index++) await createHistoryDetection(owner, `event-${index}`, {
    cameraId: index % 2 ? 'other' : 'cam', siteId: index % 3 ? 'site' : 'other',
  });
  const result = await owner.service.readDailyHistory({ ...historyRequest, expectedRevision: 10001 });
  expect(result).toMatchObject({ status: 'available', throughRevision: 10001, scope: {
    tenantId: 'tenant-a', siteId: 'site', cameraIds: ['cam'] }, historyCoverage: { valid: true, throughRevision: 10001 } });
  expect(result.daily).toEqual([{ from: historyRequest.from, to: historyRequest.from + 86400000,
    detectionCount: owner.alerts.filter(row => row.cameraId === 'cam' && row.siteId === 'site').length }]);
  expect(owner.alertModel.aggregate).toHaveBeenCalledTimes(1);
  expect(owner.session.withTransaction).toHaveBeenCalledWith(expect.any(Function), {
    readConcern: { level: 'snapshot' }, readPreference: 'primary' });
  for (const query of [owner.cursorModel.findOne.mock.results[0].value, owner.eventModel.find.mock.results[0].value,
    owner.alertModel.find.mock.results[0].value, owner.alertModel.aggregate.mock.results[0].value])
    expect(query.session).toHaveBeenCalledWith(owner.session);
  const pipeline = owner.alertModel.aggregate.mock.calls[0][0];
  expect(pipeline[0].$match).toMatchObject({ tenantId: 'tenant-a', siteId: 'site', cameraId: { $in: ['cam'] },
    ts: { $type: 'number', $gte: historyRequest.from, $lt: historyRequest.to } });
  expect(pipeline[1].$group._id.$dateTrunc).toEqual({ date: { $toDate: '$ts' }, unit: 'day', timezone: 'UTC' });
  expect(pipeline[3].$project.to.$toLong.$dateTrunc).toEqual({
    date: { $dateAdd: { startDate: '$_id', unit: 'day', amount: 1, timezone: 'UTC' } },
    unit: 'day', timezone: 'UTC',
  });
});

it.each(['tenantId', 'siteId', 'cameraIds', 'timezone', 'bounds', 'revision'])('rejects invalid daily history %s before a database read', async kind => {
  const request: any = { ...historyRequest };
  if (kind === 'tenantId') request.tenantId = ' ';
  if (kind === 'siteId') request.siteId = 'all';
  if (kind === 'cameraIds') request.cameraIds = ['cam', 'cam'];
  if (kind === 'timezone') request.timezone = 'invalid';
  if (kind === 'bounds') request.from++;
  if (kind === 'revision') request.expectedRevision = -1;
  const service = new AlertsIncidentChangesService({} as any, {} as any, {} as any);
  await expect(service.readDailyHistory(request)).rejects.toThrow('Invalid daily history');
});

it.each(['unknown', 'invalid', 'retention', 'revision'])('returns truthful %s unavailability before scanning owner history', async kind => {
  const owner = certifiedHistoryOwner();
  owner.setCursor({ revision: kind === 'revision' ? 1 : 0, historyCheckpointId: kind === 'unknown' ? undefined : 'checkpoint',
    historyVerifiedFrom: new Date('2026-01-01T00:00:00Z'),
    historyRetentionFloor: new Date(kind === 'retention' ? '2026-09-30T00:00:00Z' : '2026-01-01T00:00:00Z'),
    historyValid: kind !== 'invalid' });
  const result = await owner.service.readDailyHistory(historyRequest);
  expect(result).toMatchObject({ status: 'unavailable', daily: [], reason: kind === 'revision' ? 'history_revision_changed' :
    kind === 'retention' ? 'history_coverage_insufficient' : 'history_coverage_unavailable' });
  expect(owner.alertModel.aggregate).not.toHaveBeenCalled();
  expect(owner.alertModel.find).not.toHaveBeenCalled(); expect(owner.eventModel.find).not.toHaveBeenCalled();
});

it('certifies sparse zero history with the same revision and coverage capture', async () => {
  const result = await certifiedHistoryOwner().service.readDailyHistory(historyRequest);
  expect(result).toMatchObject({ status: 'available', daily: [], throughRevision: 0, historyCoverage: { valid: true, throughRevision: 0 } });
  expect(result.historyCoverage!.completeThrough).toBe(result.capturedAt);
});

it('counts journaled corrections, reassignments and deletions at the requested cut', async () => {
  const owner = certifiedHistoryOwner(), first = await createHistoryDetection(owner, 'first');
  const corrected = { ...first, occurredAt: historyRequest.from + 86401000 };
  await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'first', operation: 'correct', before: first, after: corrected }, owner.session);
  owner.alerts[0].ts = corrected.occurredAt;
  const second = await createHistoryDetection(owner, 'second');
  const reassigned = { ...second, cameraId: 'other' };
  await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'second', operation: 'reassign', before: second, after: reassigned }, owner.session);
  owner.alerts[1].cameraId = 'other';
  const third = await createHistoryDetection(owner, 'third');
  await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'third', operation: 'delete', before: third, after: null }, owner.session);
  owner.alerts.pop();
  expect(await owner.service.readDailyHistory({ ...historyRequest, expectedRevision: 6 })).toMatchObject({
    status: 'available', daily: [{ from: historyRequest.from + 86400000, to: historyRequest.from + 2 * 86400000, detectionCount: 1 }] });
});

it.each(['correction', 'deletion', 'journal-retention', 'before-state', 'unlinked', 'duplicate'])('refuses unjournaled %s despite row-count or historyValid claims', async mutation => {
  const owner = certifiedHistoryOwner(); await createHistoryDetection(owner, 'first');
  if (mutation === 'correction') owner.alerts[0].ts++;
  if (mutation === 'deletion') owner.alerts.splice(0);
  if (mutation === 'journal-retention') owner.changes.splice(0);
  if (mutation === 'before-state') owner.changes[0].before = owner.changes[0].after;
  if (mutation === 'unlinked') owner.alertModel.countDocuments = (filter: any) => chain(filter.$nor ? 1 : filter.incidentId ? 1 : 2);
  if (mutation === 'duplicate') owner.alerts.push({ ...owner.alerts[0] });
  expect(await owner.service.readDailyHistory({ ...historyRequest, expectedRevision: 1 })).toMatchObject({
    status: 'unavailable', reason: 'history_coverage_unavailable', daily: [], historyCoverage: { valid: false } });
  expect(owner.alertModel.aggregate).not.toHaveBeenCalled();
  expect(owner.cursorModel.updateOne).toHaveBeenCalledWith(expect.anything(), { $set: { historyValid: false } }, { session: owner.session });
});

it('rejects a nonnumeric retained timestamp rather than excluding it from daily counts', async () => {
  const owner = certifiedHistoryOwner(); await createHistoryDetection(owner, 'first');
  owner.alerts[0].ts = String(owner.alerts[0].ts);
  await expect(owner.service.readDailyHistory({ ...historyRequest, expectedRevision: 1 })).rejects.toThrow('invalid numeric event time');
  expect(owner.alertModel.aggregate).not.toHaveBeenCalled(); expect(owner.session.endSession).toHaveBeenCalledTimes(1);
});

it('pages an oversized owner with bounded queries, pinned identity and no truncated complete snapshot', async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({
    _id: new Types.ObjectId((index + 1).toString(16).padStart(24, '0')),
    id: `event-${index}`, incidentId: 'incident', ts: index, cameraId: 'camera', type: 'queue', severity: 'high',
  }));
  let revision = 16989;
  const session = { withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: jest.fn() };
  const limits: number[] = [];
  const find = jest.fn((filter: any) => {
    let selected = rows.filter(row => !filter._id || row._id.toString() > filter._id.$gt.toString());
    const query: any = chain(selected);
    query.select = () => query;
    query.limit = (limit: number) => { limits.push(limit); selected = selected.slice(0, limit); return query; };
    query.exec = async () => selected;
    return query;
  });
  const service = new AlertsIncidentChangesService({} as any,
    { findOne: () => chain({ revision }) } as any,
    { db: { startSession: async () => session }, countDocuments: () => chain(16989), find } as any);
  const first = (await service.readSnapshotPage('tenant-a', { limit: 10000 }))!;
  expect(first).toMatchObject({ totalAlerts: 16989, linkedAlerts: 16989, baselineComplete: true,
    throughRevision: 16989, hasMore: true, nextCursor: rows[249]._id.toString() });
  expect(first.detections).toHaveLength(250);
  const second = (await service.readSnapshotPage('tenant-a', { afterId: first.nextCursor!,
    throughRevision: first.throughRevision, capturedAt: first.capturedAt }))!;
  const last = (await service.readSnapshotPage('tenant-a', { afterId: second.nextCursor!,
    throughRevision: first.throughRevision, capturedAt: first.capturedAt }))!;
  expect(last).toMatchObject({ hasMore: false, nextCursor: null, capturedAt: first.capturedAt });
  expect([...first.detections, ...second.detections, ...last.detections].map(row => row.sourceEventId))
    .toEqual(rows.map(row => row.id));
  expect(limits).toEqual([251, 251, 251]);
  revision++;
  await expect(service.readSnapshotPage('tenant-a', { afterId: first.nextCursor!,
    throughRevision: first.throughRevision, capturedAt: first.capturedAt })).rejects.toThrow('changed during recovery');
  expect(find).toHaveBeenCalledTimes(3);
  expect(session.endSession).toHaveBeenCalledTimes(4);
});

it('rejects snapshot cursors without their owner revision and capture time before opening a session', async () => {
  const service = new AlertsIncidentChangesService({} as any, {} as any, {} as any);
  await expect(service.readSnapshotPage('tenant-a', { afterId: 'not-an-object-id' })).rejects.toThrow('Snapshot cursor');
  await expect(service.readSnapshotPage('tenant-a', { afterId: '000000000000000000000001' })).rejects.toThrow('Snapshot cursor');
  await expect(service.readSnapshotPage('tenant-a', { capturedAt: 'not-a-date' })).rejects.toThrow('ISO instant');
});

it('certifies only an empty owner lifecycle at owner NOW and retains immutable epoch after late corrections', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00Z'));
  try {
    const owner = historyOwner();
    await owner.service.beginNewHistoryInSession('tenant-a', owner.session);
    const checkpoint = (await owner.service.readSnapshot('tenant-a')).historyCoverage!;
    expect(checkpoint).toMatchObject({ valid: true, throughRevision: 0, verifiedFrom: '2026-07-01T00:00:00.000Z' });
    const facts = { sourceEventId: 'one', incidentId: 'incident', occurredAt: Date.parse('2026-06-01T00:00:00Z'),
      cameraId: 'cam', siteId: 'site', type: 'queue', severity: 'high' };
    await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'one', operation: 'create', before: null, after: facts }, owner.session);
    owner.alerts.push({ id: 'one', incidentId: 'incident', ts: facts.occurredAt, cameraId: 'cam', siteId: 'site', type: 'queue', severity: 'high' });
    jest.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    await owner.service.beginNewHistoryInSession('tenant-a', owner.session);
    const corrected = { ...facts, occurredAt: Date.parse('2026-07-10T00:00:00Z') };
    await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'one', operation: 'correct', before: facts, after: corrected }, owner.session);
    owner.alerts[0].ts = corrected.occurredAt;
    expect((await owner.service.readSnapshot('tenant-a')).historyCoverage).toMatchObject({ valid: true, checkpointId: checkpoint.checkpointId,
      verifiedFrom: checkpoint.verifiedFrom, throughRevision: 2, completeThrough: '2026-10-01T00:00:00.000Z' });
    expect(owner.cursorModel.create).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

it('keeps legacy cursors or existing source data unknown instead of inferring old coverage', async () => {
  for (const legacy of ['cursor', 'source', 'journal']) {
    const owner = historyOwner();
    if (legacy === 'cursor') owner.setCursor({ revision: 0 });
    if (legacy === 'source') owner.alerts.push({});
    if (legacy === 'journal') owner.changes.push({});
    await owner.service.beginNewHistoryInSession('tenant-a', owner.session);
    expect(owner.cursorModel.create).not.toHaveBeenCalled();
  }
});

it.each(['journal', 'source'])('invalidates durable history when unjournaled %s retention loses facts', async loss => {
  const owner = historyOwner(); await owner.service.beginNewHistoryInSession('tenant-a', owner.session);
  const facts = { sourceEventId: 'one', incidentId: 'incident', occurredAt: 1, cameraId: 'cam', type: 'queue', severity: 'high' };
  await owner.service.appendInSession({ tenantId: 'tenant-a', sourceEventId: 'one', operation: 'create', before: null, after: facts }, owner.session);
  owner.alerts.push({ id: 'one', incidentId: 'incident', ts: 1, cameraId: 'cam', type: 'queue', severity: 'high' });
  if (loss === 'journal') owner.changes.splice(0); else owner.alerts.splice(0);
  expect((await owner.service.readSnapshot('tenant-a')).historyCoverage?.valid).toBe(false);
  expect(owner.cursorModel.updateOne).toHaveBeenCalledWith(expect.anything(), { $set: { historyValid: false } }, { session: owner.session });
});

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
      payload: { testReplay: true },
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
    limit: jest.fn(() => alertQuery),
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
    testReplay:1,alertTags:1,'payload.testReplay':1,'payload.isTestReplay':1,'payload.testContext.kind':1,
    'payload.title':1,'payload.message':1,'payload.summary':1,
  });
  expect(snapshot).toMatchObject({
    tenantId: 'tenant-a',
    throughRevision: 7,
    detections: [
      {
        sourceEventId: 'detection-1',
        incidentId: 'incident-1',
        testReplay: true,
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
    limit: jest.fn(() => alertQuery),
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

it('refuses total-row overflow before loading facts and preserves the durable history checkpoint', async () => {
  const owner = historyOwner();
  await owner.service.beginNewHistoryInSession('tenant-a', owner.session);
  owner.alerts.push(...Array.from({ length: 10_001 }, () => ({})));
  const snapshot = await owner.service.readSnapshot('tenant-a');
  expect(snapshot).toMatchObject({ sourceContractVersion: 'alerts.incidents.changes.page.v2', totalAlerts: 10_001, detections: [], baselineComplete: false, overflow: true, resetRequired: true });
  expect(snapshot.historyCoverage).toBeUndefined();
  expect(owner.cursorModel.updateOne).not.toHaveBeenCalled();
});

it.each([10_000, 10_001])('bounds the cursor with limit+1 and refuses an over-limit stream of %d rows', async rowCount => {
  const session = { withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: jest.fn() };
  const query: any = Object.assign(chain(null), { select: () => query, cursor: () => ({
    async *[Symbol.asyncIterator]() {
      for (let index = 0; index < rowCount; index++) yield { id: `detection-${index}`, incidentId: 'incident', ts: index, cameraId: 'cam', type: 'queue', severity: 'high' };
    },
  }) });
  const alertModel: any = { db: { startSession: async () => session },
    countDocuments: jest.fn().mockImplementationOnce(() => chain(10_000)).mockImplementationOnce(() => chain(10_000)).mockImplementationOnce(() => chain(0)), find: () => query };
  const service = new AlertsIncidentChangesService({} as any, { findOne: () => chain({ revision: 0 }) } as any, alertModel);
  const snapshot = await service.readSnapshot('tenant-a');
  expect(query.limit).toHaveBeenCalledWith(10_001);
  expect(snapshot).toMatchObject({ sourceContractVersion: 'alerts.incidents.changes.page.v2', overflow: rowCount > 10_000, baselineComplete: rowCount === 10_000, resetRequired: rowCount > 10_000 });
  expect(snapshot.detections).toHaveLength(rowCount > 10_000 ? 0 : 10_000);
  expect(session.endSession).toHaveBeenCalled();
});
