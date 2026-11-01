import { ForensicsStore, retryablePersonIds } from './forensics.store';
import type { ForensicsCallbackEvent, ForensicsSearchRecord } from './forensics.types';

describe('ForensicsStore tenant boundary guards', () => {
  it('selects only terminal failed/timed-out/cancelled retry tasks and rejects active or fully successful searches', () => {
    const record = buildSearchRecord();
    expect(() => retryablePersonIds(record)).toThrow('terminal search');
    record.tasks[0].status = 'done'; record.tasks[0].internalStatus = 'completed';
    expect(() => retryablePersonIds(record)).toThrow('no failed or cancelled');
    record.tasks.push(...(['failed', 'timed_out', 'cancelled'] as const).map((internalStatus, index) => ({
      ...record.tasks[0], taskId: `failed-${index}`, personId: `person-${index + 2}`, status: 'error' as const, internalStatus,
    })));
    expect(retryablePersonIds(record)).toEqual(['person-2', 'person-3', 'person-4']);
  });

  it('reports cancelled unknown work as not retryable using its tenant, search and affected person fence', async () => {
    const query = jest.fn(async (_sql: string, _values: unknown[]) => ({ rows: [{ found: 1 }] }));
    const store = new ForensicsStore({ query } as never);
    const record = buildSearchRecord();
    record.source = { type: 'recording', recordingId: 'recording-1' };
    record.tasks[0].status = 'error'; record.tasks[0].internalStatus = 'cancelled';
    expect(await store.canRetrySearch(record)).toBe(false);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('person_id=ANY($3::text[])'),
      [record.tenantId, record.id, [record.tasks[0].personId]]);
    query.mockResolvedValueOnce({ rows: [] });
    expect(await store.canRetrySearch(record)).toBe(true);
  });

  it('does not consult predecessor dispatches for an active independent search', async () => {
    const query = jest.fn();
    const store = new ForensicsStore({ query } as never);
    const record = buildSearchRecord();
    record.source = { type: 'recording', recordingId: 'recording-1' };
    expect(await store.canRetrySearch(record)).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('tenant-scopes durable retry replay and refuses a different actor before reading the new job', async () => {
    const query = jest.fn(async () => ({ rows: [{ search_id: 'retry-search', actor_sub: 'user-a' }] }));
    const store = new ForensicsStore({} as never);
    const read = jest.spyOn(store, 'getSearchTx').mockResolvedValue(buildSearchRecord());
    await expect(store.findRetrySearchTx({ query } as never, 'tenant-a', 'search-1', 'double-click', 'user-b')).rejects.toThrow('another requester');
    expect(read).not.toHaveBeenCalled();
    await store.findRetrySearchTx({ query } as never, 'tenant-a', 'search-1', 'double-click', 'user-a');
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('tenant_id=$1 AND predecessor_search_id=$2 AND retry_key=$3'), ['tenant-a', 'search-1', 'double-click']);
    expect(read).toHaveBeenCalledWith({ query }, 'tenant-a', 'retry-search');
  });
  it('tenant-qualifies durable search child table mutations', async () => {
    const query = jest.fn(async (_sql: string, _values?: unknown[]) => ({
      rows: [{ tenant_id: 'tenant-a' }],
      rowCount: 1,
    }));
    const store = new ForensicsStore({} as never);

    await store.saveSearchTx({ query } as never, buildSearchRecord());

    const sql = normalizeSql(query);
    expect(sql).toContain(
      'WHERE forensics_searches.tenant_id = EXCLUDED.tenant_id RETURNING tenant_id',
    );
    expect(sql).toContain(
      'WHERE forensics_search_source_snapshot.tenant_id = EXCLUDED.tenant_id RETURNING tenant_id',
    );
    expect(sql).toContain(
      'DELETE FROM forensics_search_people_snapshot WHERE tenant_id = $1 AND search_id = $2',
    );
    expect(sql).toContain(
      'WHERE forensics_search_tasks.tenant_id = EXCLUDED.tenant_id AND forensics_search_tasks.search_id = EXCLUDED.search_id RETURNING tenant_id',
    );
    expect(sql).toContain('DELETE FROM forensics_results WHERE tenant_id = $1 AND search_id = $2');
    expect(sql).toContain(
      'DELETE FROM forensics_evidence_artifacts WHERE tenant_id = $1 AND search_id = $2',
    );
  });

  it('tenant-qualifies search read model child table reads', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            search_id: 'search-1',
            tenant_id: 'tenant-a',
            status: 'queued',
            request_id: null,
            source_json: {
              type: 'approvedUrl',
              url: 'https://allowed.example.com/video.mp4',
            },
            requested_by_json: null,
            errors_json: [],
            created_at: now,
            updated_at: now,
            completed_at: null,
          },
        ],
      })
      .mockResolvedValue({ rows: [] });
    const store = new ForensicsStore({} as never);

    await store.getSearchTx({ query } as never, 'tenant-a', 'search-1');

    const sql = normalizeSql(query);
    expect(sql).toContain(
      'FROM forensics_search_people_snapshot WHERE tenant_id = $1 AND search_id = $2',
    );
    expect(sql).toContain('FROM forensics_search_tasks WHERE tenant_id = $1 AND search_id = $2');
    expect(sql).toContain('ORDER BY submitted_at ASC, created_at ASC, task_id ASC');
    expect(sql).toContain('FROM forensics_results WHERE tenant_id = $1 AND search_id = $2');
    expect(sql).toContain('FROM forensics_callback_events WHERE tenant_id = $1 AND search_id = $2');
  });

  it('locks the tenant-owned search before applying an AI result', async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    const store = new ForensicsStore({} as never);

    await expect(
      store.getSearchForUpdateTx({ query } as never, 'tenant-a', 'search-1'),
    ).resolves.toBeNull();
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE'),
      ['tenant-a', 'search-1'],
    );
  });

  it('waits for the search row lock before reading and mutating a shared search', async () => {
    let releaseLock!: (value: { rows: Array<{ search_id: string }> }) => void;
    const query = jest.fn(() => new Promise<{ rows: Array<{ search_id: string }> }>((resolve) => {
      releaseLock = resolve;
    }));
    const client = { query };
    const store = new ForensicsStore({
      transaction: async (handler: (connection: unknown) => Promise<unknown>) => handler(client),
    } as never);
    const read = jest.spyOn(store, 'getSearchTx').mockResolvedValue(buildSearchRecord());
    jest.spyOn(store, 'saveSearchTx').mockResolvedValue(undefined);
    const mutate = jest.fn((record: ForensicsSearchRecord) => record);

    const pending = store.updateSearch('tenant-a', 'search-1', mutate);
    expect(read).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE'),
      ['tenant-a', 'search-1'],
    );
    releaseLock({ rows: [{ search_id: 'search-1' }] });
    await pending;
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('retains projection rows for identity audited reads and still saves changed mutations', async () => {
    const client = { query: jest.fn() };
    const store = new ForensicsStore({
      transaction: async (handler: (connection: unknown) => Promise<unknown>) => handler(client),
    } as never);
    const record = { ...buildSearchRecord(), requestedBy: undefined };
    jest.spyOn(store, 'getSearchForUpdateTx').mockResolvedValue(record);
    jest.spyOn(store, 'getSearchTx').mockResolvedValue(record);
    const save = jest.spyOn(store, 'saveSearchTx').mockResolvedValue(undefined);
    const audit = jest.spyOn(store, 'insertAuditEntryTx').mockResolvedValue(undefined);
    await store.updateSearch('tenant-a', 'search-1', current => current, {
      auditEvent: { tenantId: 'tenant-a', actorType: 'requester', eventType: 'forensics.search.read' },
    });
    expect(save).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({ searchId: 'search-1' }));
    await store.updateSearch('tenant-a', 'search-1', current => ({ ...current, requestId: 'changed' }));
    expect(save).toHaveBeenCalledWith(client, expect.objectContaining({ requestId: 'changed' }));
  });

  it('cancels active tasks and their dispatches atomically while retaining completed results', async () => {
    const record = buildSearchRecord();
    record.tasks.push({ ...record.tasks[0], taskId: 'task-complete', status: 'done', internalStatus: 'completed',
      results: [{ id: 'result-1', personId: 'person-1', personName: 'Person 1' }] });
    const query = jest.fn(async () => ({ rows: [] }));
    const client = { query };
    const transaction = jest.fn(async (run: (connection: unknown) => Promise<unknown>) => run(client));
    const store = new ForensicsStore({ transaction } as never);
    jest.spyOn(store, 'getSearchForUpdateTx').mockResolvedValue(record);
    jest.spyOn(store, 'getSearchTx').mockResolvedValue(record);
    const save = jest.spyOn(store, 'saveSearchTx').mockResolvedValue(undefined);
    const audit = jest.spyOn(store, 'insertAuditEntryTx').mockResolvedValue(undefined);

    await store.cancelSearch('tenant-a', 'search-1', 'user-a', 'Stop this search');
    expect(record.tasks[0]).toMatchObject({ internalStatus: 'cancelled', cancelledBy: 'user-a', cancellationReason: 'Stop this search', errorDetail: { code: 'user_cancelled' } });
    expect(record.tasks[1].internalStatus).toBe('completed');
    expect(record.results).toHaveLength(1);
    expect(save).toHaveBeenCalledWith(client, record);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("status IN ('pending','retry','processing')"), ['tenant-a', 'search-1', ['task-1']]);
    expect(audit).toHaveBeenCalledWith(client, expect.objectContaining({ eventType: 'forensics.search.cancelled' }));
    await store.cancelSearch('tenant-a', 'search-1', 'user-a', 'Different repeated reason');
    expect(save).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(record.tasks[0].cancellationReason).toBe('Stop this search');
  });

  it('fails closed when an upsert hits another tenant row', async () => {
    const query = jest.fn(async () => ({ rows: [], rowCount: 0 }));
    const store = new ForensicsStore({} as never);

    await expect(store.saveSearchTx({ query } as never, buildSearchRecord())).rejects.toThrow(
      /tenant boundary check failed/i,
    );
  });

  it('requires tenant ids for audit writes', async () => {
    const query = jest.fn();
    const store = new ForensicsStore({} as never);

    await expect(
      store.insertAuditEntryTx({ query } as never, {
        tenantId: '',
        actorType: 'system',
        eventType: 'forensics.test',
      }),
    ).rejects.toThrow(/tenantId is required/i);
    expect(query).not.toHaveBeenCalled();
  });

  it('tenant-qualifies callback event dedupe and processed updates', async () => {
    const query = jest.fn(async (_sql: string, _values?: unknown[]) => ({
      rows: [{ event_id: 'event-1', tenant_id: 'tenant-a' }],
      rowCount: 1,
    }));
    const store = new ForensicsStore({} as never);

    await store.insertCallbackEventTx({ query } as never, 'tenant-a', buildCallbackEvent());
    await store.markCallbackEventProcessedTx({ query } as never, 'tenant-a', 'event-1');

    const sql = normalizeSql(query);
    expect(sql).toContain(
      'ON CONFLICT (search_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE SET',
    );
    expect(sql).toContain(
      'WHERE forensics_callback_events.tenant_id = EXCLUDED.tenant_id RETURNING event_id',
    );
    expect(sql).toContain(
      'UPDATE forensics_callback_events SET processed_at = NOW() WHERE tenant_id = $1 AND event_id = $2 RETURNING event_id',
    );
  });
});

function buildSearchRecord(): ForensicsSearchRecord {
  return {
    id: 'search-1',
    tenantId: 'tenant-a',
    status: 'queued',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    source: {
      type: 'approvedUrl',
      url: 'https://allowed.example.com/video.mp4',
    },
    people: [
      {
        personId: 'person-1',
        personName: 'Person 1',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
    ],
    tasks: [
      {
        taskId: 'task-1',
        personId: 'person-1',
        personName: 'Person 1',
        status: 'queued',
        internalStatus: 'dispatch_pending',
        submittedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        results: [],
      },
    ],
    results: [],
    errors: [],
  };
}

function buildCallbackEvent(): ForensicsCallbackEvent {
  return {
    eventId: 'event-1',
    searchId: 'search-1',
    taskId: 'task-1',
    status: 'done',
    dedupeKey: 'search-1:task-1:done',
    receivedAt: '2026-01-01T00:00:00.000Z',
    payloadSnapshot: {},
  };
}

function normalizeSql(query: { mock: { calls: Array<[unknown, ...unknown[]]> } }): string {
  return query.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ').trim()).join(' ');
}
