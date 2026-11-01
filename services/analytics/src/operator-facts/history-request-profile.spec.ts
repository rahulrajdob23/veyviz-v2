import { HistoryRequestProfiler } from './history-request-profile';

const window = { from: '2026-10-30T00:00:00.000Z', to: '2026-10-31T00:00:00.000Z', limit: 500 };

describe('bounded owner-local history request profiling', () => {
  it('isolates overlapping async requests and emits exactly one aggregate per request', async () => {
    const records: string[] = [];
    const profile = new HistoryRequestProfiler(record => records.push(record));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = profile.run({ ...window, limit: 1 }, () => profile.phase('progress_fetch', async () => {
      profile.count('progress_rows_fetched', 1); await gate;
      profile.count('progress_rows_fetched', 2); return 'first';
    }));
    const second = profile.run({ ...window, limit: 2 }, async () => {
      profile.count('progress_rows_fetched', 10);
      return profile.total('current', async () => profile.sync('receipt_compare', () => 'second'));
    });
    await expect(second).resolves.toBe('second'); release();
    await expect(first).resolves.toBe('first');
    expect(records).toHaveLength(2);
    const [a, b] = records.map(record => JSON.parse(record)).sort((a, b) => a.window.limit - b.window.limit);
    expect(a.counts.progress_rows_fetched).toBe(3); expect(b.counts.progress_rows_fetched).toBe(10);
    expect(a.profileId).not.toBe(b.profileId);
    expect(a.phases.progress_fetch.calls).toBe(1); expect(a.inclusiveTotals.history.calls).toBe(1);
    expect(a.phases).not.toHaveProperty('receipt_compare');
    expect(b.phases.receipt_compare.calls).toBe(1); expect(b.inclusiveTotals.current.calls).toBe(1);
    expect(b.timingSemantics).toBe('inclusive_totals_and_aggregate_phase_work_are_not_additive');
  });

  it('preserves the original failure without logging error bodies or invented unrun timings', async () => {
    const records: string[] = [], error = new Error('private credential and payload');
    const profile = new HistoryRequestProfiler(record => records.push(record));
    await expect(profile.run(window, () => profile.phase('config_rpc_wait', async () => { throw error; })))
      .rejects.toBe(error);
    const result = JSON.parse(records[0]);
    expect(result.outcome).toBe('error'); expect(result.phases.config_rpc_wait.failures).toBe(1);
    expect(result.phases).not.toHaveProperty('config_parse'); expect(result.counts).toEqual({});
    expect(records.join('')).not.toContain('private credential');
  });

  it('caps records at fifty, sanitizes metadata and cannot change results when logging fails', async () => {
    const records: string[] = [];
    const profile = new HistoryRequestProfiler(record => records.push(record), 500);
    for (let index = 0; index < 52; index++) {
      await expect(profile.run({ ...window, from: 'private'.repeat(1000), tenantId: 'private-tenant' } as typeof window,
        async () => 0)).resolves.toBe(0);
    }
    expect(records).toHaveLength(50);
    expect(records.every(record => record.length < 2000 && !record.includes('private'))).toBe(true);
    const failedLogger = new HistoryRequestProfiler(() => { throw new Error('logger failure'); });
    await expect(failedLogger.run(window, async () => 7)).resolves.toBe(7);
    await expect(failedLogger.run(window, async () => { throw new Error('product failure'); }))
      .rejects.toThrow('product failure');
  });

  it('records actual work once while memo hits remain counts and nested scopes emit no second record', async () => {
    const records: string[] = [];
    const profile = new HistoryRequestProfiler(record => records.push(record));
    await profile.run(window, async () => {
      await profile.phase('receipt_query', async () => 1);
      await profile.phase('ledger_list_query', async () => profile.count('ledger_list_rows_returned', 2));
      await profile.phase('correction_history', async () => profile.count('correction_history_items', 1));
      profile.count('receipt_memo_hits', 3);
      await profile.run(window, async () => profile.count('progress_snapshot_memo_hits'));
    });
    expect(records).toHaveLength(1);
    expect(JSON.parse(records[0])).toMatchObject({ counts: { receipt_memo_hits: 3, progress_snapshot_memo_hits: 1,
      ledger_list_rows_returned: 2, correction_history_items: 1 },
      phases: { receipt_query: { calls: 1, failures: 0 }, ledger_list_query: { calls: 1 }, correction_history: { calls: 1 } } });
  });
});
