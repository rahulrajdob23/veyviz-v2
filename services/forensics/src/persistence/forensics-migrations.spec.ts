import { FORENSICS_DB_MIGRATIONS } from './forensics-migrations';

describe('forensics enterprise migrations', () => {
  const sql = FORENSICS_DB_MIGRATIONS[0]?.statements.join('\n') ?? '';

  it('creates the required durable enterprise tables', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_searches');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_search_source_snapshot');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_search_people_snapshot');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_search_tasks');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_dispatch_attempts');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_callback_events');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_results');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_evidence_artifacts');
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

describe('generic AI inbox additive migration', () => {
  it('keeps one generic provider owner without requiring synthetic person searches', () => {
    const migration = FORENSICS_DB_MIGRATIONS.find(
      (entry) => entry.id === '20260911_forensics_ai_inbox_v1',
    );
    expect(migration).toBeDefined();
    const sql = migration!.statements.join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_ai_jobs');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS forensics_ai_notices');
    expect(sql).toContain('UNIQUE (tenant_id,request_id)');
    expect(sql).toContain('UNIQUE(tenant_id,result_id)');
    expect(sql).toContain('idx_forensics_ai_jobs_ready');
    expect(sql).toContain('idx_forensics_ai_jobs_lease');
    expect(sql).toContain('idx_forensics_ai_notices_coalesce');
    expect(sql).not.toContain('REFERENCES forensics_searches');
    expect(sql).not.toContain('person_id');
  });
});
