import { ForensicsDispatchOutboxStore } from './forensics-outbox.store';

describe('ForensicsDispatchOutboxStore', () => {
  it('locks the predecessor and commits retry search, dispatch and receipt on one transaction; replay creates no second dispatch', async () => {
    const request = buildDispatchRecord().request;
    const search = { id: 'retry-search', tenantId: 'tenant-demo', predecessorSearchId: 'search-1', status: 'queued',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', source: request.source,
      people: [request.person], tasks: [{ taskId: 'retry-task', personId: 'person-1', personName: 'Person One', status: 'queued', submittedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }], results: [], errors: [] };
    const previous = { ...search, id: 'search-1', tasks: [{ ...search.tasks[0], status: 'error', internalStatus: 'failed' }] };
    const query = jest.fn(async (sql: string) => ({ rows: sql.includes('SELECT 1 FROM forensics_dispatch_attempts') ? [] : [{ tenant_id: 'tenant-demo' }], rowCount: 1 }));
    const client = { query };
    const owner = { assertTenantWritableTx: jest.fn(async () => undefined), withTransaction: jest.fn(async run => run(client)), getSearchForUpdateTx: jest.fn(async () => previous),
      findRetrySearchTx: jest.fn(async () => null as unknown), hasUncertainProcessorDispatch: jest.fn(async () => false), saveSearchTx: jest.fn(async () => undefined),
      insertAuditEntryTx: jest.fn(async () => undefined), getSearch: jest.fn(async () => search) };
    const outbox = new ForensicsDispatchOutboxStore({} as never, owner as never);
    const retry = { predecessorId: 'search-1', retryKey: 'click-1', actorId: 'user-a' };
    await outbox.persistSearchAndDispatches(search as never, [{ ...request, searchId: 'retry-search', taskId: 'retry-task' }], retry);
    expect(owner.getSearchForUpdateTx.mock.invocationCallOrder[0]).toBeLessThan(owner.saveSearchTx.mock.invocationCallOrder[0]);
    expect(owner.saveSearchTx).toHaveBeenCalledWith(client, expect.objectContaining({ predecessorSearchId: 'search-1' }));
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO forensics_retry_receipts'), ['tenant-demo', 'search-1', 'click-1', 'user-a', 'retry-search']);
    const writes = query.mock.calls.length;
    owner.findRetrySearchTx.mockResolvedValue(search);
    await outbox.persistSearchAndDispatches(search as never, [], retry);
    expect(query).toHaveBeenCalledTimes(writes); expect(owner.saveSearchTx).toHaveBeenCalledTimes(1);
  });
  it('blocks manual retry while a processor outcome is uncertain', async () => {
    const previous = { tasks: [{ personId: 'person-1', status: 'error', internalStatus: 'cancelled' }] };
    const client = { query: jest.fn(async () => ({ rows: [{ uncertain: 1 }] })) };
    const owner = { assertTenantWritableTx: jest.fn(async () => undefined), withTransaction: jest.fn(async run => run(client)), getSearchForUpdateTx: jest.fn(async () => previous),
      findRetrySearchTx: jest.fn(async () => null), hasUncertainProcessorDispatch: jest.fn(async () => true), saveSearchTx: jest.fn() };
    const outbox = new ForensicsDispatchOutboxStore({} as never, owner as never);
    const request = buildDispatchRecord().request;
    const search = { id: 'retry-search', tenantId: 'tenant-demo', status: 'queued',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', source: request.source,
      people: [request.person], tasks: [{ taskId: 'retry-task', personId: 'person-1', personName: 'Person One', status: 'queued', submittedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }], results: [], errors: [] };
    await expect(outbox.persistSearchAndDispatches(search as never, [],
      { predecessorId: 'search-1', retryKey: 'click', actorId: 'user-a' })).rejects.toThrow('requires reconciliation');
    expect(owner.saveSearchTx).not.toHaveBeenCalled();
    expect(owner.hasUncertainProcessorDispatch).toHaveBeenCalledWith('tenant-demo', 'search-1', ['person-1'], client);
  });
  it('allows a new independent search without looking up a predecessor dispatch', async () => {
    const request = buildDispatchRecord().request;
    const search = { id: 'new-search', tenantId: 'tenant-demo', status: 'queued',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', source: request.source,
      people: [request.person], tasks: [{ taskId: 'new-task', personId: 'person-1', personName: 'Person One', status: 'queued', submittedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }], results: [], errors: [] };
    const client = { query: jest.fn(async (_sql: string) => ({ rows: [{ tenant_id: 'tenant-demo' }], rowCount: 1 })) };
    const owner = { assertTenantWritableTx: jest.fn(async () => undefined), withTransaction: jest.fn(async run => run(client)), saveSearchTx: jest.fn(async () => undefined),
      insertAuditEntryTx: jest.fn(async () => undefined), getSearch: jest.fn(async () => search) };
    const outbox = new ForensicsDispatchOutboxStore({} as never, owner as never);
    await outbox.persistSearchAndDispatches(search as never, [{ ...request, searchId: 'new-search', taskId: 'new-task' }]);
    expect(owner.saveSearchTx).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls.every(([sql]) => !String(sql).includes('SELECT 1 FROM forensics_dispatch_attempts'))).toBe(true);
  });

  it('qualifies returned columns when claiming due dispatches', async () => {
    const row = buildDispatchRow('processing');
    const query = jest.fn().mockResolvedValue({ rows: [row] });
    const client = { query };
    const db = {
      transaction: jest.fn(async (callback) => callback(client)),
    };
    const store = new ForensicsDispatchOutboxStore(db as never, {} as never);

    const claimed = await store.claimDueDispatches(1);

    const sql = String(query.mock.calls[0][0]).replace(/\s+/g, ' ');
    expect(sql).toContain('RETURNING outbox.outbox_id, outbox.tenant_id');
    expect(sql).not.toMatch(/RETURNING\s+outbox_id,/);
    expect(sql).toContain("COALESCE(request_json->>'target', 'processor') = ANY($3::text[])");
    expect(sql).toContain("status IN ('pending', 'retry', 'processing')");
    expect(sql).toContain('(lease_until IS NULL OR lease_until <= NOW())');
    expect(claimed[0]?.id).toBe(row.outbox_id);
    // Persisted pre-variant rows still resolve to processor.
    expect(claimed[0]?.request.target).toBe('processor');
    expect(query.mock.calls[0]?.[1]).toEqual([1, expect.any(Number), ['processor', 'ai_inbox']]);
  });

  it('commits processor acceptance and its search update in the same transaction', async () => {
    const record = buildDispatchRecord();
    const client = { query: jest.fn(async () => ({ rows: [buildDispatchRow('accepted')] })) };
    const search = { id: record.searchId, tenantId: record.tenantId };
    const owner = { assertTenantWritableTx: jest.fn(async () => undefined), withTransaction: jest.fn(async run => run(client)), getSearchForUpdateTx: jest.fn(async () => search),
      saveSearchTx: jest.fn(async () => undefined) };
    const outbox = new ForensicsDispatchOutboxStore({} as never, owner as never);
    await outbox.markAccepted(record, 'job-1', current => ({ ...current, status: 'running' }));
    expect(owner.getSearchForUpdateTx).toHaveBeenCalledWith(client, record.tenantId, record.searchId);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(owner.saveSearchTx).toHaveBeenCalledWith(client, { ...search, status: 'running' });
  });

  it('tenant-qualifies dispatch terminal state transitions', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [buildDispatchRow('accepted')],
    });
    const db = { query };
    const store = new ForensicsDispatchOutboxStore(db as never, {} as never);
    const record = buildDispatchRecord();

    await store.markAccepted(record, 'job-1');
    await store.markRetry(record, 'retry me');
    await store.markDead(record, 'dead');

    const sql = query.mock.calls
      .map(([statement]) => String(statement).replace(/\s+/g, ' ').trim())
      .join(' ');
    expect(sql).toContain(
      'WHERE outbox_id = $1 AND tenant_id = $3 AND search_id = $4 AND task_id = $5',
    );
    expect(sql).toContain(
      'WHERE outbox_id = $1 AND tenant_id = $4 AND search_id = $5 AND task_id = $6',
    );
    expect(sql).toContain("AND status = 'processing' AND attempt_count = $6");
    expect(sql).toContain("AND status = 'processing' AND attempt_count = $7");
    expect(query.mock.calls[0][1]).toEqual([
      record.id, 'job-1', record.tenantId, record.searchId, record.taskId, record.attemptCount,
    ]);
    expect(query.mock.calls[1][1].at(-1)).toBe(record.attemptCount);
    expect(query.mock.calls[2][1].at(-1)).toBe(record.attemptCount);
  });

  it('fails closed when a dispatch state transition does not match tenant identity', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });
    const db = { query };
    const store = new ForensicsDispatchOutboxStore(db as never, {} as never);

    await expect(store.markAccepted(buildDispatchRecord(), 'job-1')).rejects.toThrow(
      /tenant boundary check failed/i,
    );
  });
});

function buildDispatchRecord() {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-demo',
    searchId: 'search-1',
    taskId: 'task-1',
    personId: 'person-1',
    status: 'processing' as const,
    attemptCount: 1,
    maxAttempts: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    request: {
      target: 'processor' as const,
      searchId: 'search-1',
      taskId: 'task-1',
      tenantId: 'tenant-demo',
      source: { type: 'recording' as const, recordingId: 'recording-1' },
      person: {
        personId: 'person-1',
        personName: 'Person One',
        faceUrl: 'https://media.example.com/faces/person-1.jpg',
      },
      callbackUrl: 'http://forensics-service:7001/callback',
    },
    nextAttemptAt: Date.parse('2026-01-01T00:00:00.000Z'),
    leaseUntil: Date.parse('2026-01-01T00:01:00.000Z'),
  };
}

function buildDispatchRow(status: 'processing' | 'accepted') {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    outbox_id: '11111111-1111-4111-8111-111111111111',
    tenant_id: 'tenant-demo',
    search_id: 'search-1',
    task_id: 'task-1',
    person_id: 'person-1',
    status,
    attempt_count: 1,
    max_attempts: 5,
    created_at: now,
    updated_at: now,
    next_attempt_at: now,
    lease_until: now,
    last_attempt_at: now,
    accepted_at: status === 'accepted' ? now : null,
    completed_at: status === 'accepted' ? now : null,
    external_job_id: status === 'accepted' ? 'job-1' : null,
    last_error: null,
    request_json: {
      searchId: 'search-1',
      taskId: 'task-1',
      tenantId: 'tenant-demo',
      source: { type: 'recording', recordingId: 'recording-1' },
      person: {
        personId: 'person-1',
        personName: 'Person One',
        faceUrl: 'https://media.example.com/faces/person-1.jpg',
      },
      callbackUrl: 'http://forensics-service:7001/callback',
    },
  };
}
