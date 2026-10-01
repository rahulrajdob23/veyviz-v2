import { ForensicsStore } from './forensics.store';
import type { ForensicsCallbackEvent, ForensicsSearchRecord } from './forensics.types';

describe('ForensicsStore tenant boundary guards', () => {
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
