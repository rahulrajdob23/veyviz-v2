import { ReportIncidentProjectionService } from './report-incident-projection.service';

type Row = Record<string, unknown>;
type FakeQuery = {
  session: (_session?: unknown) => FakeQuery;
  lean: () => FakeQuery;
  sort: (_sort?: Row) => FakeQuery;
  limit: (_limit?: number) => FakeQuery;
  maxTimeMS: (_limit?: number) => FakeQuery;
  exec: () => Promise<unknown>;
};

function asRow(value: unknown): Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Row) : {};
}

function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or')
      return Array.isArray(expected) && expected.some((choice) => matches(row, asRow(choice)));
    const actual = key.split('.').reduce<unknown>((value, part) => asRow(value)[part], row);
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const condition = expected as Row;
      const comparable = (value: unknown): number | string | undefined =>
        value instanceof Date
          ? value.getTime()
          : typeof value === 'number' || typeof value === 'string'
            ? value
            : undefined;
      let hasOperator = false;
      if ('$exists' in condition) {
        hasOperator = true;
        if ((actual !== undefined) !== condition.$exists) return false;
      }
      if ('$gt' in condition) {
        hasOperator = true;
        const current = comparable(actual);
        const lowerBound = comparable(condition.$gt);
        if (current === undefined || lowerBound === undefined || current <= lowerBound) return false;
      }
      if ('$gte' in condition) {
        hasOperator = true;
        const current = comparable(actual);
        const lowerBound = comparable(condition.$gte);
        if (current === undefined || lowerBound === undefined || current < lowerBound) return false;
      }
      if ('$lt' in condition) {
        hasOperator = true;
        const current = comparable(actual);
        const upperBound = comparable(condition.$lt);
        if (current === undefined || upperBound === undefined || current >= upperBound)
          return false;
      }
      if ('$in' in condition) {
        hasOperator = true;
        if (Array.isArray(condition.$in) && !condition.$in.includes(actual)) return false;
      }
      return hasOperator || JSON.stringify(actual) === JSON.stringify(condition);
    }
    return actual === expected;
  });
}

function fakeModel() {
  const rows: Row[] = [];
  const model: Row & { rows: Row[] } = {
    rows,
    db: {
      startSession: async () => ({
        withTransaction: async (operation: () => Promise<unknown>) => operation(),
        endSession: async () => undefined,
      }),
    },
  };
  const query = (getValue: () => unknown) => {
    const q: FakeQuery = {
      session: () => q,
      lean: () => q,
      sort: () => q,
      limit: () => q,
      maxTimeMS: () => q,
      exec: async () => structuredClone(getValue()),
    };
    return q;
  };
  model.findOne = (filter: Row) => query(() => rows.find((row) => matches(row, filter)) ?? null);
  model.find = (filter: Row) => query(() => rows.filter((row) => matches(row, filter)));
  model.countDocuments = (filter: Row) => query(() => rows.filter((row) => matches(row, filter)).length);
  model.updateOne = (filter: Row, update: Row, options: Row = {}) => ({
    exec: async () => {
      let row = rows.find((candidate) => matches(candidate, filter));
      if (!row && options.upsert) {
        row = { ...filter, ...(update.$setOnInsert ?? {}) };
        rows.push(row as Row);
      }
      if (!row) return { modifiedCount: 0 };
      Object.assign(row, update.$set ?? {});
      for (const key of Object.keys(asRow(update.$unset))) delete row[key];
      for (const [key, value] of Object.entries(asRow(update.$inc))) {
        const current = row[key];
        row[key] = (typeof current === 'number' ? current : Number(current ?? 0)) + Number(value);
      }
      return { modifiedCount: 1, matchedCount: 1 };
    },
  });
  model.updateMany = (filter: Row, update: Row) => ({
    exec: async () => {
      const updated = rows.filter((row) => matches(row, filter));
      for (const row of updated) {
        Object.assign(row, update.$set ?? {});
      }
      return { modifiedCount: updated.length };
    },
  });
  model.deleteMany = (filter: Row) => ({
    exec: async () => {
      const kept = rows.filter((row) => !matches(row, filter));
      rows.splice(0, rows.length, ...kept);
      return { deletedCount: rows.length - kept.length };
    },
  });
  model.deleteOne = (filter: Row) => ({
    exec: async () => {
      const index = rows.findIndex((row) => matches(row, filter));
      if (index >= 0) rows.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  });
  model.replaceOne = (filter: Row, replacement: Row) => ({
    exec: async () => {
      const index = rows.findIndex((row) => matches(row, filter));
      if (index >= 0) rows[index] = replacement;
      else rows.push(replacement);
      return { modifiedCount: 1 };
    },
  });
  model.create = jest.fn(async (values: Row[], _options?: Row) => {
    rows.push(...values.map((value) => ({ ...value })));
    return values;
  });
  model.insertMany = jest.fn(async (values: Row[], _options?: Row) => {
    rows.push(...values.map((value) => ({ ...value })));
    return values;
  });
  return model;
}

function harness() {
  const cursor = fakeModel();
  const detections = fakeModel();
  const mutations = fakeModel();
  const buckets = fakeModel();
  const bucketCursors = fakeModel();
  return {
    service: new ReportIncidentProjectionService(
      cursor as never,
      detections as never,
      mutations as never,
      buckets as never,
      bucketCursors as never,
    ),
    cursor,
    detections,
    mutations,
    buckets,
    bucketCursors,
  };
}

const before = {
  sourceEventId: 'det-1',
  incidentId: 'inc-a',
  occurredAt: 3_700_000,
  cameraId: 'cam-1',
  siteId: 'site-a',
  floorId: 'floor-1',
  floorName: 'Ground',
  zoneId: 'zone-1',
  zoneName: 'Entry',
  type: 'queue',
  category: 'people',
  severity: 'high',
};
const second = { ...before, sourceEventId: 'det-2' };
const correctedBefore = {
  ...before,
  occurredAt: 7_300_000,
  type: 'crowd',
  category: 'crowd',
};
const after = {
  ...correctedBefore,
  incidentId: 'inc-b',
};

function snapshot(throughRevision: number, detections: Row[], baselineComplete = true) {
  return {
    sourceContractVersion: 'alerts.incidents.changes.page.v2',
    tenantId: 'tenant-a',
    throughRevision,
    capturedAt: '2026-10-01T12:00:00.000Z',
    detections,
    totalAlerts: detections.length,
    baselineComplete,
    overflow: false,
    resetRequired: false,
  };
}

const recoveryScope = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['cam-1'], from: 0, to: 10_000_000, timezone: 'UTC' };
it('keeps aggregate detections and bucket counts inside the supplied camera union', async () => {
  const h = harness();
  const orphan = {...before, sourceEventId: 'orphan-event', incidentId: 'orphan-incident', cameraId: 'orphan-camera'};
  const owner = {readSnapshot: async () => snapshot(2, [before, orphan]),
    readPage: async ({afterRevision}: {afterRevision: number}) => currentPage(afterRevision)};
  const facts = await h.service.readFacts({...recoveryScope, siteId: 'all'}, '2026-10-01T12:00:00.000Z', owner, true);
  expect(facts.total).toBe(1);
  expect(facts.detectionTotal).toBe(1);
  expect(facts.hourly?.[0].detectionCount).toBe(1);
  expect(facts.daily?.[0].detectionCount).toBe(1);
  expect(facts.reportSnapshot.identityEvidence?.sourceEventIds).toEqual([before.sourceEventId]);
});
function currentPage(afterRevision: number) {
  return { sourceContractVersion: 'alerts.incidents.changes.page.v2', events: [], afterRevision,
    nextCursor: afterRevision, highWatermark: afterRevision, retainedFromRevision: 1, hasMore: false, resetRequired: false };
}

it('preserves replay metadata from an owner snapshot through persisted detection facts', async () => {
  const h = harness();
  const owner = {readSnapshot: jest.fn(async () => snapshot(2, [{...before, testReplay: true}, second])),
    readPage: jest.fn(async ({afterRevision}: {afterRevision: number}) => currentPage(afterRevision))};
  const facts = await h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', owner);
  expect(h.detections.rows.find(row => row.sourceEventId === before.sourceEventId)?.testReplay).toBe(true);
  expect(facts.byType).toEqual([{type: 'queue', count: 1, testReplay: true}]);
  expect(facts.total).toBe(1);
  expect(facts.detectionTotal).toBe(2);
  expect(facts.hourly?.[0].detectionCount).toBe(2);
});

it.each([undefined, 'alerts.incidents.journal.page.v1'])('replaces a controlled legacy checkpoint with unknown or %s identity only from a verified v2 owner snapshot', async sourceContractVersion => {
  const h = harness();
  h.cursor.rows.push({ generationId: 'retained', tenantId: 'tenant-a', ownerRevision: 99, baselineComplete: true, resetRequired: false, sourceContractVersion });
  h.detections.rows.push({ generationId: 'retained', tenantId: 'tenant-a', ...after });
  h.mutations.rows.push({ generationId: 'retained', tenantId: 'tenant-a', eventId: 'old', revision: 99 });
  const owner = { readSnapshot: jest.fn(async () => snapshot(2, [before, second])),
    readPage: jest.fn(async ({ afterRevision }: { afterRevision: number }) => currentPage(afterRevision)) };
  const facts = await h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', owner);
  expect(owner.readSnapshot).toHaveBeenCalledTimes(1);
  expect(h.cursor.rows[0]).toMatchObject({ ownerRevision: 2, baselineRevision: 2, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  expect(h.mutations.rows).toEqual([]);
  expect(facts.total).toBe(1);
  expect(facts.hourly?.[0]?.detectionCount).toBe(2);
});

it.each([undefined, 'alerts.incidents.journal.page.v1'])('refuses an unadvertised or wrong snapshot owner contract %s before mutating derived rows', async sourceContractVersion => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 99, baselineComplete: true, resetRequired: false });
  h.detections.rows.push({ tenantId: 'tenant-a', ...after });
  const retained = JSON.stringify([h.cursor.rows, h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows]);
  const owner = { readSnapshot: async () => ({ ...snapshot(2, [before]), sourceContractVersion }), readPage: jest.fn(async () => currentPage(99)) };
  await expect(h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', owner)).rejects.toThrow('contract');
  expect(JSON.stringify([h.cursor.rows, h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows])).toBe(retained);
});

it('refuses a wrong advertised change-page contract before applying/resetting an identified cursor', async () => {
  const h = harness();
  h.cursor.rows.push({ generationId: 'retained', tenantId: 'tenant-a', ownerRevision: 1, baselineComplete: true, resetRequired: false, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  const retained = JSON.stringify([h.cursor.rows, h.bucketCursors.rows]);
  const owner = { readSnapshot: jest.fn(), readPage: async () => ({ ...currentPage(1), sourceContractVersion: 'alerts.incidents.journal.page.v1', resetRequired: true }) };
  await expect(h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', owner)).rejects.toThrow('contract');
  expect(JSON.stringify([h.cursor.rows, h.bucketCursors.rows])).toBe(retained);
  expect(owner.readSnapshot).not.toHaveBeenCalled();
});

it('preserves existing derived rows and refuses a bounded native snapshot overflow', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 1, baselineComplete: true, resetRequired: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  h.detections.rows.push({ tenantId: 'tenant-a', ...before });
  h.mutations.rows.push({ tenantId: 'tenant-a', eventId: 'retained', revision: 1 });
  const retained = JSON.stringify([h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows]);
  await expect(h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', { readSnapshot: async () => ({ ...snapshot(2, []), overflow: true, resetRequired: true, baselineComplete: false }), readPage: jest.fn() })).rejects.toThrow('safe recovery bound');
  expect(JSON.stringify([h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows])).toBe(retained);
  expect(h.cursor.rows[0]).toMatchObject({ ownerRevision: 1, resetRequired: true });
});

it('recovers an overflowing owner snapshot through bounded pages at one revision', async () => {
  const h = harness();
  const detections = Array.from({ length: 251 }, (_, index) => ({ ...before,
    sourceEventId: `paged-${index}`, incidentId: `incident-${index}` }));
  const envelope = { ...snapshot(251, []), totalAlerts: 251, linkedAlerts: 251 };
  const cursor = '000000000000000000000250';
  const readSnapshotPage = jest.fn(async (input: { afterId?: string }) => input.afterId
    ? { ...envelope, detections: detections.slice(250), nextCursor: null, hasMore: false }
    : { ...envelope, detections: detections.slice(0, 250), nextCursor: cursor, hasMore: true });
  const facts = await h.service.readFacts(recoveryScope, envelope.capturedAt, {
    readSnapshot: async () => ({ ...envelope, overflow: true, resetRequired: true, baselineComplete: false }),
    readSnapshotPage, readPage: async () => currentPage(251),
  });
  expect(readSnapshotPage).toHaveBeenNthCalledWith(2, { tenantId: 'tenant-a', limit: 250,
    afterId: cursor, throughRevision: 251, capturedAt: envelope.capturedAt });
  expect(facts.detectionTotal).toBe(251);
  expect(facts.completeness).toBe('complete');
  expect(h.detections.rows).toHaveLength(251);
  const batches = (h.detections.insertMany as jest.Mock).mock.calls;
  expect(batches.map(([values]) => values.length)).toEqual([250, 1]);
  expect(batches[0][1].ordered).toBe(true);
  expect(batches[0][1].session).toBe(batches[1][1].session);
  expect(batches[0][1].session).toBeUndefined();
  const bucketBatches = (h.buckets.insertMany as jest.Mock).mock.calls;
  expect(bucketBatches.map(([values]) => values.length)).toEqual([250, 250, 2]);
  expect(bucketBatches.every(([, options]) => options.ordered === true && options.session === bucketBatches[0][1].session)).toBe(true);
  expect(bucketBatches[0][1].session).toBeUndefined();
});

it.each(['revision', 'identity', 'count', 'cursor', 'tenant'])('refuses a %s snapshot page mismatch before replacing derived rows', async fault => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 1, baselineComplete: true,
    resetRequired: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  h.detections.rows.push({ tenantId: 'tenant-a', ...before });
  const retained = JSON.stringify([h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows]);
  const envelope = { ...snapshot(2, []), totalAlerts: 2, linkedAlerts: 2 };
  const cursor = '000000000000000000000001';
  const readSnapshotPage = async (input: { afterId?: string }) => !input.afterId
    ? { ...envelope, detections: [before], nextCursor: cursor, hasMore: true }
    : { ...envelope, detections: fault === 'count' ? [] : [fault === 'identity' ? before : second],
      nextCursor: fault === 'cursor' ? cursor : null, hasMore: fault === 'cursor',
      ...(fault === 'revision' ? { throughRevision: 3 } : {}),
      ...(fault === 'tenant' ? { tenantId: 'foreign' } : {}) };
  await expect(h.service.readFacts(recoveryScope, envelope.capturedAt, {
    readSnapshot: async () => ({ ...envelope, overflow: true, resetRequired: true, baselineComplete: false }),
    readSnapshotPage, readPage: jest.fn(),
  })).rejects.toThrow('snapshot page');
  expect(JSON.stringify([h.detections.rows, h.mutations.rows, h.buckets.rows, h.bucketCursors.rows])).toBe(retained);
});

it('replays corrections atomically, moves time buckets, and leaves previously materialized facts unchanged', async () => {
  const h = harness();
  let revision = 1;
  let changes: Array<Row & { revision: number }> = [];
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(1, [before, second])),
    readPage: jest.fn(
      async ({
        afterRevision,
        throughRevision,
      }: {
        afterRevision: number;
        throughRevision?: number;
      }) => {
        const high = throughRevision ?? revision;
        const events = changes.filter(
          (event) => event.revision > afterRevision && event.revision <= high,
        );
        return {
          sourceContractVersion: 'alerts.incidents.changes.page.v2',
          events,
          afterRevision,
          nextCursor: events.at(-1)?.revision ?? afterRevision,
          highWatermark: high,
          retainedFromRevision: high > 0 ? 1 : 0,
          hasMore: false,
          resetRequired: false,
        };
      },
    ),
  };
  const scope = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['cam-1'],
    from: 0,
    to: 10_000_000,
    timezone: 'UTC',
  };
  const first = await h.service.readFacts(scope, '2026-10-01T12:00:00.000Z', owner);
  expect(h.detections.insertMany).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ tenantId: 'tenant-a', ...before }),
      expect.objectContaining({ tenantId: 'tenant-a', ...second }),
    ]),
    expect.objectContaining({ ordered: true }),
  );
  expect(first.total).toBe(1);
  expect(first.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 2 },
  ]);
  expect(first.reportSnapshot).toMatchObject({
    timezone: 'UTC',
    sourceContractVersion: 'alerts.incidents.changes.page.v2',
    freshness: { status: 'current', ownerRevision: 1 },
    missingData: [],
  });
  expect(h.buckets.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'cam-1',
        timezone: 'UTC',
        period: 'hour',
        from: 3_600_000,
        to: 7_200_000,
        metric: 'grouped_incidents',
        incidentId: 'inc-a',
        sourceContractVersion: 'alerts.incidents.changes.page.v2',
        detectionCount: 2,
        dimensions: expect.objectContaining({
          type: 'queue',
          category: 'people',
          severity: 'high',
        }),
      }),
    ]),
  );
  expect(h.bucketCursors.rows[0]).toMatchObject({
    tenantId: 'tenant-a',
    timezone: 'UTC',
    sourceRevision: 1,
    sourceContractVersion: 'alerts.incidents.changes.page.v2',
  });

  revision = 3;
  changes = [
    {
      tenantId: 'tenant-a',
      eventId: 'mutation-2',
      revision: 2,
      sourceEventId: 'det-1',
      operation: 'correct',
      before,
      after: correctedBefore,
    },
    {
      tenantId: 'tenant-a',
      eventId: 'mutation-3',
      revision: 3,
      sourceEventId: 'det-1',
      operation: 'reassign',
      before: correctedBefore,
      after,
    },
  ];
  const corrected = await h.service.readFacts(scope, '2026-10-01T12:01:00.000Z', owner);

  expect(corrected.total).toBe(2);
  expect(corrected.detectionTotal).toBe(2);
  expect(corrected.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 1 },
    { from: 7_200_000, to: 10_800_000, incidentCount: 1, detectionCount: 1 },
  ]);
  expect(corrected.byType).toEqual([
    { type: 'crowd', count: 1 },
    { type: 'queue', count: 1 },
  ]);
  expect(corrected.journalCursor.throughRevision).toBe(3);
  expect(corrected.journalCursor.fromRevision).toBe(1);
  expect(first.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 2 },
  ]);
  expect(h.detections.rows).toHaveLength(2);
  expect(h.detections.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tenantId: 'tenant-a', ...second }),
      expect.objectContaining({ tenantId: 'tenant-a', ...after }),
    ]),
  );
  expect(h.mutations.rows).toEqual([
    expect.objectContaining({ tenantId: 'tenant-a', eventId: 'mutation-2', revision: 2 }),
    expect.objectContaining({ tenantId: 'tenant-a', eventId: 'mutation-3', revision: 3 }),
  ]);
  expect(h.buckets.rows).toHaveLength(4);
  expect(h.buckets.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        incidentId: 'inc-a',
        period: 'hour',
        dimensions: expect.objectContaining({ type: 'queue' }),
        detectionCount: 1,
      }),
      expect.objectContaining({
        incidentId: 'inc-b',
        period: 'hour',
        dimensions: expect.objectContaining({ type: 'crowd', category: 'crowd' }),
        detectionCount: 1,
      }),
    ]),
  );
  expect(h.bucketCursors.rows[0]).toMatchObject({ sourceRevision: 3 });
  expect(owner.readPage.mock.calls.map(([input]) => input.afterRevision)).toEqual([1, 1]);

  // Re-reading at the same revision is a replay with no duplicate projection event.
  const bucketRowsBeforeReplay = structuredClone(h.buckets.rows);
  await h.service.readFacts(scope, '2026-10-01T12:02:00.000Z', owner);
  expect(h.mutations.rows).toHaveLength(2);
  expect(h.buckets.rows).toEqual(bucketRowsBeforeReplay);
});

it('captures only authorized facts at the exact fixed revision in the persistence transaction', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ownerRevision: 7,
    baselineRevision: 4, baselineComplete: true, resetRequired: false,
    sourceContractVersion: 'alerts.incidents.changes.page.v2', snapshotCapturedAt: '2026-10-01T11:00:00.000Z' });
  h.detections.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ...before },
    { tenantId: 'tenant-a', generationId: 'generation-1', ...before, sourceEventId: 'hidden', cameraId: 'hidden' });
  const persist = jest.fn(async (_session, cut) => cut);
  const cut = await h.service.captureFixedCut(recoveryScope, 7, persist);
  expect(cut).toMatchObject({ ownerRevision: 7, baselineRevision: 4, events: [{ sourceEventId: 'det-1' }] });
  expect(persist).toHaveBeenCalledTimes(1);
  await expect(h.service.captureFixedCut(recoveryScope, 6, persist)).rejects.toThrow('watermark_unavailable');
  await expect(h.service.captureFixedCut(recoveryScope, 8, persist)).rejects.toThrow('watermark_pending');
  expect(persist).toHaveBeenCalledTimes(1);
});

it('reads an indexed cached cut as partial with its real as-of and authorized camera scope', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ownerRevision: 7,
    baselineRevision: 4, baselineComplete: true, resetRequired: false,
    sourceContractVersion: 'alerts.incidents.changes.page.v2', snapshotCapturedAt: '2026-10-01T11:00:00.000Z' });
  h.detections.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ...before },
    { tenantId: 'tenant-a', generationId: 'generation-1', ...before, sourceEventId: 'hidden', cameraId: 'hidden' });
  const facts = await h.service.readCachedFacts(recoveryScope, '2026-10-01T12:00:00.000Z', true);
  expect(facts).toMatchObject({ total: 1, completeness: 'partial',
    journalCursor: { fromRevision: 4, throughRevision: 7, baselineComplete: true }, reportSnapshot: {
      capturedAt: '2026-10-01T11:00:00.000Z', completeness: 'partial',
      freshness: { status: 'partial', ownerRevision: 7 }, missingData: ['alerts_projection_not_caught_up'],
      identityEvidence: { completeness: 'partial', sourceEventIds: ['det-1'] },
    } });
});

it('records a refresh only for the requested tenant and increments its request fence', async () => {
  const h = harness();
  await h.service.requestRefresh('tenant-a');
  await h.service.requestRefresh('tenant-a');
  expect(h.cursor.rows).toHaveLength(1);
  expect(h.cursor.rows[0]).toMatchObject({ tenantId: 'tenant-a', refreshRequested: true,
    refreshState: 'pending', refreshVersion: 2 });
  await expect(h.service.requestRefresh('  ')).rejects.toThrow('requires a tenant');
});

it('stages a pinned snapshot one page at a time before publishing its generation', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 0, baselineRevision: 0,
    baselineComplete: false, resetRequired: true, refreshLeaseToken: 'lease-1',
    refreshLeaseUntil: new Date(Date.now() + 60_000) });
  const nextCursor = 'a'.repeat(24);
  const owner = { readSnapshot: jest.fn(), readPage: jest.fn(), readSnapshotPage: jest.fn()
    .mockResolvedValueOnce({ ...snapshot(2, [before, second]), detections: [before], linkedAlerts: 2,
      nextCursor, hasMore: true })
    .mockResolvedValueOnce({ ...snapshot(2, [before, second]), detections: [second], linkedAlerts: 2,
      nextCursor: null, hasMore: false }) };

  expect(await h.service.advanceSnapshot('tenant-a', owner, 'lease-1')).toBe(false);
  expect(h.cursor.rows[0].generationId).toBeUndefined();
  expect(asRow(h.cursor.rows[0].snapshotStage)).toMatchObject({ processed: 1, nextCursor, throughRevision: 2 });
  expect(await h.service.advanceSnapshot('tenant-a', owner, 'lease-1')).toBe(true);
  expect(h.cursor.rows[0]).toMatchObject({ ownerRevision: 2, baselineComplete: true, resetRequired: false });
  expect(h.cursor.rows[0].snapshotStage).toBeUndefined();
  expect(h.detections.rows).toHaveLength(2);
  expect(owner.readSnapshotPage).toHaveBeenLastCalledWith(expect.objectContaining({ afterId: nextCursor,
    throughRevision: 2, capturedAt: '2026-10-01T12:00:00.000Z' }));
});

it('fails closed before staging a page when the tenant projection storage limit is reached', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 0, baselineRevision: 0,
    baselineComplete: false, resetRequired: true, refreshLeaseToken: 'lease-1',
    refreshLeaseUntil: new Date(Date.now() + 60_000) });
  h.detections.countDocuments = () => { const q: FakeQuery = { session: () => q, lean: () => q,
    sort: () => q, limit: () => q, maxTimeMS: () => q, exec: async () => 1_000_000 }; return q; };
  const owner = { readSnapshot: jest.fn(), readPage: jest.fn(), readSnapshotPage: jest.fn()
    .mockResolvedValue({ ...snapshot(1, [before]), linkedAlerts: 1, nextCursor: null, hasMore: false }) };
  await expect(h.service.advanceSnapshot('tenant-a', owner, 'lease-1')).rejects.toThrow('storage limit reached');
  expect(h.detections.rows).toHaveLength(0);
  expect(h.cursor.rows[0].generationId).toBeUndefined();
});

it('does not publish a staged snapshot after the worker lease expires', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', ownerRevision: 0, baselineRevision: 0,
    baselineComplete: false, resetRequired: true, refreshLeaseToken: 'lease-1',
    refreshLeaseUntil: new Date(Date.now() - 1) });
  const owner = { readSnapshot: jest.fn(), readPage: jest.fn(), readSnapshotPage: jest.fn() };
  await expect(h.service.advanceSnapshot('tenant-a', owner, 'lease-1')).rejects.toThrow('lease was lost');
  expect(owner.readSnapshotPage).not.toHaveBeenCalled();
  expect(h.detections.rows).toHaveLength(0);
});

it('advances one committed change page per background pass and resumes from its cursor', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ownerRevision: 0,
    baselineRevision: 0, baselineComplete: true, resetRequired: false,
    sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  const changes = [before, second].map((event, index) => ({ tenantId: 'tenant-a',
    eventId: `event-${index + 1}`, revision: index + 1, sourceEventId: event.sourceEventId,
    operation: 'create', before: null, after: event }));
  const owner = {
    readSnapshot: jest.fn(),
    readPage: jest.fn(async ({ afterRevision }: { afterRevision: number }) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2', events: [changes[afterRevision]],
      afterRevision, nextCursor: afterRevision + 1, highWatermark: 2, retainedFromRevision: 1,
      hasMore: afterRevision === 0, resetRequired: false,
    })),
  };

  expect(await h.service.advanceChanges('tenant-a', owner)).toBe(false);
  expect(h.cursor.rows[0].ownerRevision).toBe(1);
  expect(owner.readPage).toHaveBeenCalledTimes(1);
  expect(await h.service.advanceChanges('tenant-a', owner)).toBe(true);
  expect(h.cursor.rows[0].ownerRevision).toBe(2);
  expect(h.detections.rows).toHaveLength(2);
  expect(owner.readSnapshot).not.toHaveBeenCalled();
});

it('rejects an owner page larger than the bounded request', async () => {
  const h = harness();
  h.cursor.rows.push({ tenantId: 'tenant-a', generationId: 'generation-1', ownerRevision: 0,
    baselineRevision: 0, baselineComplete: true, resetRequired: false,
    sourceContractVersion: 'alerts.incidents.changes.page.v2' });
  const changes = Array.from({ length: 251 }, (_, index) => ({ tenantId: 'tenant-a', eventId: `event-${index}`,
    revision: index + 1, sourceEventId: `source-${index}`, operation: 'create', before: null,
    after: { ...before, sourceEventId: `source-${index}` } }));
  await expect(h.service.advanceChanges('tenant-a', { readSnapshot: jest.fn(), readPage: async () => ({
    sourceContractVersion: 'alerts.incidents.changes.page.v2', events: changes, afterRevision: 0,
    nextCursor: 251, highWatermark: 251, retainedFromRevision: 1, hasMore: false, resetRequired: false,
  }) })).rejects.toThrow('exceeds requested limit');
  expect(h.cursor.rows[0].ownerRevision).toBe(0);
});

it('does not start an unbounded snapshot recovery from a bounded change pass', async () => {
  const h = harness();
  const owner = { readSnapshot: jest.fn(), readPage: jest.fn() };
  expect(await h.service.advanceChanges('tenant-a', owner)).toBe(false);
  expect(owner.readSnapshot).not.toHaveBeenCalled();
  expect(owner.readPage).not.toHaveBeenCalled();
});

it('restricts named-site facts and buckets to authorized cameras', async () => {
  const h = harness();
  const hidden = { ...before, sourceEventId: 'det-hidden', incidentId: 'inc-hidden', cameraId: 'cam-hidden' };
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(2, [before, hidden])),
    readPage: jest.fn(async ({ afterRevision }: { afterRevision: number }) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2', events: [], afterRevision,
      nextCursor: afterRevision, highWatermark: 2, retainedFromRevision: 1, hasMore: false, resetRequired: false,
    })),
  };

  const facts = await h.service.readFacts(recoveryScope, '2026-10-01T12:00:00.000Z', owner, true);

  expect(facts.total).toBe(1);
  expect(facts.detectionTotal).toBe(1);
  expect(facts.hourly?.reduce((sum, bucket) => sum + bucket.detectionCount, 0)).toBe(1);
  expect(facts.daily?.reduce((sum, bucket) => sum + bucket.detectionCount, 0)).toBe(1);
  expect(facts.reportSnapshot.identityEvidence?.sourceEventIds).toEqual(['det-1']);
});

it('recovers a cursor gap from an owner snapshot and preserves partial coverage truth', async () => {
  const h = harness();
  let snapshotReads = 0;
  const owner = {
    readSnapshot: jest.fn(async () => {
      snapshotReads += 1;
      return snapshot(
        snapshotReads === 1 ? 1 : 3,
        snapshotReads === 1 ? [before] : [after],
        snapshotReads === 1,
      );
    }),
    readPage: jest.fn(async ({ afterRevision }: { afterRevision: number }) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 3,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: afterRevision < 3,
    })),
  };

  const facts = await h.service.readFacts(
    {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['cam-1'],
      from: 0,
      to: 10_000_000,
      timezone: 'UTC',
    },
    '2026-10-01T12:00:00.000Z',
    owner,
  );

  expect(snapshotReads).toBe(2);
  expect(facts.completeness).toBe('partial');
  expect(facts.journalCursor.throughRevision).toBe(3);
  expect(facts.journalCursor.fromRevision).toBe(3);
  expect(h.cursor.rows[0]).toMatchObject({
    ownerRevision: 3,
    baselineComplete: false,
    resetRequired: false,
  });
  expect(h.detections.rows).toEqual([expect.objectContaining({ tenantId: 'tenant-a', ...after })]);
  expect(h.buckets.rows).toHaveLength(2);
  expect(h.buckets.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ incidentId: 'inc-b', timezone: 'UTC', detectionCount: 1 }),
      expect.objectContaining({ incidentId: 'inc-b', period: 'day', detectionCount: 1 }),
    ]),
  );
});

it('deduplicates one incident across stored dimension rows while summing detections', async () => {
  const h = harness();
  const queue = { ...before, sourceEventId: 'det-queue' };
  const crowd = {
    ...before,
    sourceEventId: 'det-crowd',
    type: 'crowd',
    category: 'crowd',
  };
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(1, [queue, crowd])),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 1,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    })),
  };

  const facts = await h.service.readFacts(
    {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['cam-1'],
      from: 0,
      to: 10_000_000,
      timezone: 'UTC',
    },
    '2026-10-01T12:00:00.000Z',
    owner,
  );

  expect(facts.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 2 },
  ]);
  expect(h.buckets.rows.filter((row: Row) => row.period === 'hour')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        incidentId: 'inc-a',
        detectionCount: 1,
        dimensions: expect.objectContaining({ type: 'queue' }),
      }),
      expect.objectContaining({
        incidentId: 'inc-a',
        detectionCount: 1,
        dimensions: expect.objectContaining({ type: 'crowd' }),
      }),
    ]),
  );
});

it('keys and rebuilds buckets for the explicit report timezone across a DST-shortened day', async () => {
  const h = harness();
  const occurrence = Date.parse('2026-03-08T16:30:00.000Z');
  const event = { ...before, occurredAt: occurrence };
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(1, [event])),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 1,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    })),
  };
  const scope = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['cam-1'],
    from: Date.parse('2026-03-08T05:00:00.000Z'),
    to: Date.parse('2026-03-09T04:00:00.000Z'),
    timezone: 'America/New_York',
  };

  const facts = await h.service.readFacts(scope, '2026-03-09T04:01:00.000Z', owner);

  expect(facts.timezone).toBe('America/New_York');
  expect(facts.daily).toEqual([
    {
      from: scope.from,
      to: scope.to,
      incidentCount: 1,
      detectionCount: 1,
    },
  ]);
  expect(facts.hourly).toEqual([
    {
      from: Date.parse('2026-03-08T16:00:00.000Z'),
      to: Date.parse('2026-03-08T17:00:00.000Z'),
      incidentCount: 1,
      detectionCount: 1,
    },
  ]);
  expect(h.buckets.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        timezone: 'America/New_York',
        period: 'day',
        from: scope.from,
        to: scope.to,
      }),
    ]),
  );
  expect(h.bucketCursors.rows).toEqual([
    expect.objectContaining({ timezone: 'America/New_York', sourceRevision: 1 }),
  ]);
});

it('uses persisted summaries for complete buckets and recomputes only a partial edge bucket', async () => {
  const h = harness();
  const first = { ...before, occurredAt: 3_610_000 };
  const second = { ...before, sourceEventId: 'det-2', occurredAt: 3_660_000 };
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(2, [first, second])),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 2,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    })),
  };
  const scope = {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    cameraIds: ['cam-1'],
    from: 3_660_000,
    to: 3_720_000,
    timezone: 'UTC',
  };

  const fullBucket = await h.service.readFacts(
    { ...scope, from: 0, to: 7_200_000 },
    '2026-10-01T12:00:00.000Z',
    owner,
  );
  const edgeBucket = await h.service.readFacts(scope, '2026-10-01T12:01:00.000Z', owner);

  expect(fullBucket.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 2 },
  ]);
  expect(edgeBucket.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 1 },
  ]);
  expect(edgeBucket.detectionTotal).toBe(1);
  expect(h.bucketCursors.rows[0]).toMatchObject({ sourceRevision: 2 });
});

it('derives summaries from events if the bucket snapshot becomes stale during recovery', async () => {
  const h = harness();
  const first = { ...before, occurredAt: 3_610_000 };
  const second = { ...before, sourceEventId: 'det-2', occurredAt: 3_660_000 };
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(2, [first, second])),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 2,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    })),
  };
  const service = h.service as unknown as {
    readProjection: (scope: Row) => Promise<Row>;
  };
  const readProjection = service.readProjection.bind(h.service);
  service.readProjection = async (scope) => {
    const projection = await readProjection(scope);
    return {
      ...projection,
      bucketRevision: Number(projection.ownerRevision) - 1,
      bucketRows: [],
    };
  };

  const facts = await h.service.readFacts(
    {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['cam-1'],
      from: 0,
      to: 7_200_000,
      timezone: 'UTC',
    },
    '2026-10-01T12:00:00.000Z',
    owner,
  );

  expect(facts.hourly).toEqual([
    { from: 3_600_000, to: 7_200_000, incidentCount: 1, detectionCount: 2 },
  ]);
  expect(facts.daily).toEqual([{ from: 0, to: 86_400_000, incidentCount: 1, detectionCount: 2 }]);
  expect(facts.reportSnapshot.freshness?.status).toBe('recomputed');
});

it('refreshes a partial baseline after the owner has repaired the missing history', async () => {
  const h = harness();
  h.cursor.rows.push({
    generationId: 'retained',
    tenantId: 'tenant-a',
    sourceContractVersion: 'alerts.incidents.changes.page.v2',
    ownerRevision: 1,
    baselineRevision: 1,
    baselineComplete: false,
    resetRequired: false,
  });
  h.detections.rows.push({ generationId: 'retained', tenantId: 'tenant-a', ...before });
  const owner = {
    readSnapshot: jest.fn(async () => snapshot(2, [before, second], true)),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 2,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    })),
  };

  const facts = await h.service.readFacts(
    {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraIds: ['cam-1'],
      from: 0,
      to: 10_000_000,
      timezone: 'UTC',
    },
    '2026-10-01T12:00:00.000Z',
    owner,
  );

  expect(owner.readSnapshot).toHaveBeenCalledTimes(1);
  expect(facts.completeness).toBe('complete');
  expect(facts.detectionTotal).toBe(2);
  expect(h.cursor.rows[0]).toMatchObject({
    ownerRevision: 2,
    baselineRevision: 2,
    baselineComplete: true,
    resetRequired: false,
  });
});

it('includes historical detections from removed cameras in all-site reports without crossing tenants', async () => {
  const h = harness();
  h.cursor.rows.push({
    generationId: 'retained',
    tenantId: 'tenant-a',
    sourceContractVersion: 'alerts.incidents.changes.page.v2',
    ownerRevision: 0,
    baselineRevision: 0,
    baselineComplete: true,
    resetRequired: false,
  });
  h.detections.rows.push(
    { generationId: 'retained', tenantId: 'tenant-a', ...before },
    {
      tenantId: 'tenant-a',
      generationId: 'retained',
      ...before,
      sourceEventId: 'det-removed-camera',
      incidentId: 'inc-removed-camera',
      cameraId: 'cam-removed',
    },
    { tenantId: 'tenant-b', ...before, sourceEventId: 'det-other-tenant' },
  );
  const owner = {
    readSnapshot: jest.fn(),
    readPage: jest.fn(async ({ afterRevision }: Row) => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2',
      events: [],
      afterRevision,
      nextCursor: afterRevision,
      highWatermark: 0,
      retainedFromRevision: 0,
      hasMore: false,
      resetRequired: false,
    })),
  };

  const facts = await h.service.readFacts(
    {
      tenantId: 'tenant-a',
      siteId: 'all',
      cameraIds: ['cam-1'],
      from: 0,
      to: 10_000_000,
      timezone: 'UTC',
    },
    '2026-10-01T12:00:00.000Z',
    owner,
  );

  expect(facts.detectionTotal).toBe(2);
  expect(facts.byType).toEqual([{ type: 'queue', count: 2 }]);
  expect(owner.readSnapshot).not.toHaveBeenCalled();
});
