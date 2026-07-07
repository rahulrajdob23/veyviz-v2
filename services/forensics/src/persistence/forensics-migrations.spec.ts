import { FORENSICS_DB_MIGRATIONS } from './forensics-migrations';

describe('forensics enterprise migrations', () => {
  const sql = FORENSICS_DB_MIGRATIONS[0]?.statements.join('\n') ?? '';

  it('creates the required durable enterprise tables', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_searches');
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS forensics_search_source_snapshot',
    );
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS forensics_search_people_snapshot',
    );
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_search_tasks');
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS forensics_dispatch_attempts',
    );
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS forensics_callback_events',
    );
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_results');
    expect(sql).toContain(
      'CREATE TABLE IF NOT EXISTS forensics_evidence_artifacts',
    );
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_audit_events');
  });

  it('creates strong lookup and dedupe indexes', () => {
    expect(sql).toContain('idx_forensics_searches_tenant_created_at');
    expect(sql).toContain('idx_forensics_search_tasks_person_id');
    expect(sql).toContain('idx_forensics_search_tasks_processor_job');
    expect(sql).toContain('idx_forensics_results_search_id');
    expect(sql).toContain('idx_forensics_results_task_id');
    expect(sql).toContain('idx_forensics_results_person_id');
    expect(sql).toContain('idx_forensics_dispatch_attempts_due');
    expect(sql).toContain('idx_forensics_callback_events_dedupe');
  });
});
