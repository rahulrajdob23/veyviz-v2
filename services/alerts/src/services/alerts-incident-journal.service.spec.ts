import { AlertsIncidentJournalService } from './alerts-incident-journal.service';

describe('AlertsIncidentJournalService', () => {
  const input = {
    tenantId: 'tenant-a',
    sourceEventId: 'alert-a',
    incidentId: 'incident-a',
    occurredAt: 1_800_000_000_000,
    cameraId: 'camera-a',
    siteId: 'site-a',
    type: 'queue_threshold',
    category: 'operational',
    severity: 'high',
  };

  it('retains replay warning as additive journal provenance with the same native source/revision', async () => {
    const { service } = buildStore();
    await service.append({ ...input, testReplay: true });
    const page = await service.readPage('tenant-a', 0, 1);
    expect(page.events[0]).toMatchObject({ sourceEventId: input.sourceEventId, revision: 1, occurredAt: input.occurredAt, testReplay: true });
  });

  function buildStore() {
    const rows: Array<Record<string, any>> = [];
    const revisions = new Map<string, number>();
    let transactionTail = Promise.resolve();
    const session = {
      withTransaction: jest.fn(async (operation: () => Promise<void>) => {
        const prior = transactionTail;
        let release!: () => void;
        transactionTail = new Promise<void>((resolve) => (release = resolve));
        await prior;
        try {
          return await operation();
        } finally {
          release();
        }
      }),
      endSession: jest.fn(async () => undefined),
    };
    const query = <T>(operation: () => T | Promise<T>) => {
      let bound = Number.POSITIVE_INFINITY;
      const chain: any = {
        session: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn((value: number) => {
          bound = value;
          return chain;
        }),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn(async () => {
          const value = await operation();
          return Array.isArray(value) ? value.slice(0, bound) : value;
        }),
      };
      return chain;
    };
    const eventModel = {
      db: { startSession: jest.fn(async () => session) },
      findOne: jest.fn(({ tenantId, sourceEventId }) =>
        query(
          () =>
            rows.find(
              (row) =>
                row.tenantId === tenantId &&
                row.sourceEventId === sourceEventId,
            ) ?? null,
        ),
      ),
      create: jest.fn(async ([row]) => {
        if (
          rows.some(
            (existing) =>
              existing.tenantId === row.tenantId &&
              existing.sourceEventId === row.sourceEventId,
          )
        ) {
          throw Object.assign(new Error('duplicate source event'), {
            code: 11000,
          });
        }
        const stored = { ...row };
        rows.push(stored);
        return [{ toObject: () => stored }];
      }),
      find: jest.fn(({ tenantId, revision }) =>
        query(() =>
          rows
            .filter(
              (row) =>
                row.tenantId === tenantId &&
                row.revision > revision.$gt &&
                row.revision <= revision.$lte,
            )
            .sort((a, b) => a.revision - b.revision),
        ),
      ),
    };
    const cursorModel = {
      findOneAndUpdate: jest.fn(({ tenantId }) =>
        query(() => {
          const revision = (revisions.get(tenantId) ?? 0) + 1;
          revisions.set(tenantId, revision);
          return { tenantId, revision };
        }),
      ),
      findOne: jest.fn(({ tenantId }) =>
        query(() => {
          const revision = revisions.get(tenantId);
          return revision === undefined ? null : { tenantId, revision };
        }),
      ),
    };
    return {
      service: new AlertsIncidentJournalService(
        eventModel as any,
        cursorModel as any,
      ),
      rows,
      revisions,
      session,
    };
  }

  it('allocates one tenant revision when concurrent retries append the same source event', async () => {
    const { service, rows, revisions } = buildStore();
    const [first, retry] = await Promise.all([
      service.append(input),
      service.append(input),
    ]);

    expect([first.created, retry.created].sort()).toEqual([false, true]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: 'tenant-a',
      sourceEventId: 'alert-a',
      incidentId: 'incident-a',
      occurredAt: input.occurredAt,
      revision: 1,
    });
    expect(revisions.get('tenant-a')).toBe(1);
  });

  it('pages in revision order and requires resync if retained history has a gap', async () => {
    const { service, rows } = buildStore();
    await service.append(input);
    await service.append({
      ...input,
      sourceEventId: 'alert-b',
      occurredAt: input.occurredAt + 1,
    });

    const page = await service.readPage('tenant-a', 0, 1);
    expect(page).toMatchObject({
      events: [{ revision: 1, sourceEventId: 'alert-a' }],
      nextCursor: 1,
      highWatermark: 2,
      hasMore: true,
      resetRequired: false,
    });

    rows.shift();
    await expect(service.readPage('tenant-a', 0)).resolves.toMatchObject({
      events: [],
      highWatermark: 2,
      retainedFromRevision: 2,
      resetRequired: true,
    });
    await expect(service.readPage('tenant-a', 3)).rejects.toThrow(
      'afterRevision is beyond the requested journal watermark',
    );
  });

  it('does not advance a cursor past a gap inside a page', async () => {
    const { service, rows } = buildStore();
    await service.append(input);
    await service.append({
      ...input,
      sourceEventId: 'alert-b',
      occurredAt: input.occurredAt + 1,
    });
    await service.append({
      ...input,
      sourceEventId: 'alert-c',
      occurredAt: input.occurredAt + 2,
    });

    rows.splice(1, 1);
    await expect(service.readPage('tenant-a', 0, 3)).resolves.toMatchObject({
      events: [],
      nextCursor: 0,
      highWatermark: 3,
      retainedFromRevision: 3,
      resetRequired: true,
    });
  });

  it('pins later pages to the first page watermark and reports a missing tail', async () => {
    const { service, rows } = buildStore();
    await service.append(input);
    const first = await service.readPage('tenant-a', 0, 1);
    await service.append({
      ...input,
      sourceEventId: 'alert-b',
      occurredAt: input.occurredAt + 1,
    });

    const pinned = await service.readPage(
      'tenant-a',
      1,
      1,
      first.highWatermark,
    );
    expect(pinned).toMatchObject({
      events: [],
      highWatermark: 1,
      nextCursor: 1,
      hasMore: false,
      resetRequired: false,
    });
    rows.splice(0, 2);
    await expect(service.readPage('tenant-a', 1, 1, 2)).resolves.toMatchObject({
      events: [],
      nextCursor: 1,
      highWatermark: 2,
      resetRequired: true,
    });
  });
});
