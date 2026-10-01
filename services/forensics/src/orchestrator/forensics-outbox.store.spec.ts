import { ForensicsDispatchOutboxStore } from './forensics-outbox.store';

describe('ForensicsDispatchOutboxStore', () => {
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
    expect(claimed[0]?.id).toBe(row.outbox_id);
    // Persisted pre-variant rows still resolve to processor.
    expect(claimed[0]?.request.target).toBe('processor');
    expect(query.mock.calls[0]?.[1]).toEqual([1, expect.any(Number), ['processor', 'ai_inbox']]);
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
