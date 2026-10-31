import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Logger } from '@nestjs/common';

type Phase = 'config_rpc_wait' | 'config_parse' | 'progress_fetch' | 'progress_validation_hash' |
  'receipt_prepare' | 'receipt_query' | 'receipt_compare' | 'totals_query' | 'ledger_list_query' | 'correction_history' | 'progress_range_fold' | 'progress_gap_union';
type Total = 'configuration' | 'current' | 'history';
type Count = 'config_snapshot_reuse' | 'progress_snapshot_memo_hits' | 'progress_rows_fetched' |
  'progress_rows_considered' | 'receipt_memo_hits' | 'receipt_inputs' | 'receipt_batches' |
  'receipt_rows_returned' | 'totals_queries' | 'totals_rows_returned' | 'ledger_list_queries' |
  'ledger_list_rows_returned' | 'correction_history_queries' | 'correction_history_items' |
  'progress_validation_memo_hits' | 'progress_range_rows_considered' | 'progress_gap_pairs' | 'progress_unique_gap_pairs';
type Timing = { calls: number; milliseconds: number; failures: number };
type Context = { phases: Partial<Record<Phase, Timing>>; totals: Partial<Record<Total, Timing>>;
  counts: Partial<Record<Count, number>> };

/** Owner-local, bounded diagnostics; no identifiers or error bodies enter the record. */
export class HistoryRequestProfiler {
  private readonly context = new AsyncLocalStorage<Context>();
  private remaining: number;
  constructor(private readonly emit: (record: string) => void, maximumRecords = 50) {
    this.remaining = Number.isSafeInteger(maximumRecords) ? Math.max(0, Math.min(50, maximumRecords)) : 50;
  }

  async run<T>(window: { from: string; to: string; limit: number }, read: () => Promise<T>): Promise<T> {
    if (this.context.getStore() || this.remaining <= 0) return read();
    this.remaining--;
    const context: Context = { phases: {}, totals: {}, counts: {} };
    const profileId = randomUUID();
    let outcome = 'error';
    return this.context.run(context, async () => {
      try {
        const result = await this.total('history', read);
        outcome = 'success';
        return result;
      } finally {
        try {
          this.emit(JSON.stringify({ kind: 'analytics_history_request_profile', version: 1,
            profileId, processId: process.pid,
            ...(process.env.HOSTNAME && /^[a-zA-Z0-9.-]{1,128}$/.test(process.env.HOSTNAME)
              ? { pod: process.env.HOSTNAME } : {}),
            window: {
              from: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(window.from) ? window.from : null,
              to: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(window.to) ? window.to : null,
              limit: Number.isSafeInteger(window.limit) && window.limit >= 1 && window.limit <= 500 ? window.limit : null,
            }, outcome,
            timingSemantics: 'inclusive_totals_and_aggregate_phase_work_are_not_additive',
            inclusiveTotals: context.totals, phases: context.phases, counts: context.counts }));
        } catch { /* Diagnostics must never change the product result. */ }
      }
    });
  }

  count(name: Count, amount = 1) {
    const context = this.context.getStore();
    if (context && Number.isSafeInteger(amount) && amount >= 0)
      context.counts[name] = Math.min(Number.MAX_SAFE_INTEGER, (context.counts[name] ?? 0) + amount);
  }

  private record(timings: Partial<Record<Phase | Total, Timing>>, name: Phase | Total, start: number, failed: boolean) {
    const row = timings[name] ??= { calls: 0, milliseconds: 0, failures: 0 };
    row.calls++; row.milliseconds += performance.now() - start; row.failures += Number(failed);
    row.milliseconds = Math.round(row.milliseconds * 1000) / 1000;
  }

  async phase<T>(name: Phase, read: () => Promise<T>): Promise<T> {
    const context = this.context.getStore();
    if (!context) return read();
    const start = performance.now(); let failed = true;
    try { const result = await read(); failed = false; return result; }
    finally { this.record(context.phases, name, start, failed); }
  }

  sync<T>(name: Phase, read: () => T): T {
    const context = this.context.getStore();
    if (!context) return read();
    const start = performance.now(); let failed = true;
    try { const result = read(); failed = false; return result; }
    finally { this.record(context.phases, name, start, failed); }
  }

  async total<T>(name: Total, read: () => Promise<T>): Promise<T> {
    const context = this.context.getStore();
    if (!context) return read();
    const start = performance.now(); let failed = true;
    try { const result = await read(); failed = false; return result; }
    finally { this.record(context.totals, name, start, failed); }
  }
}

const logger = new Logger('AnalyticsHistoryProfile');
export const historyRequestProfile = new HistoryRequestProfiler(record => logger.log(record));
