export type ForensicsMigration = {
  id: string;
  statements: string[];
};

export const FORENSICS_MIGRATIONS_TABLE = 'schema_migrations';

export const FORENSICS_DB_MIGRATIONS: ForensicsMigration[] = [
  {
    id: '20260418_enterprise_forensics_pg_v1',
    statements: [
      `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_searches (
          search_id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'error')),
          request_id TEXT,
          source_json JSONB NOT NULL,
          requested_by_json JSONB,
          errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          completed_at TIMESTAMPTZ,
          created_row_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_row_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_searches_tenant_updated
        ON forensics_searches (tenant_id, updated_at DESC)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_searches_tenant_created_at
        ON forensics_searches (tenant_id, created_at DESC)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_searches_status
        ON forensics_searches (status)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_search_source_snapshot (
          search_id TEXT PRIMARY KEY REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          source_type TEXT NOT NULL CHECK (source_type IN ('recording', 'approvedUrl')),
          source_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_source_snapshot_search
        ON forensics_search_source_snapshot (search_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_search_people_snapshot (
          snapshot_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          sort_index INTEGER NOT NULL,
          face_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          person_snapshot_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_forensics_search_people_snapshot_unique
        ON forensics_search_people_snapshot (search_id, person_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_people_snapshot_person
        ON forensics_search_people_snapshot (person_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_search_people (
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          sort_index INTEGER NOT NULL,
          person_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (search_id, person_id)
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_people_lookup
        ON forensics_search_people (tenant_id, search_id, sort_index)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_search_tasks (
          task_id TEXT PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'error')),
          processor_job_id TEXT,
          submitted_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          completed_at TIMESTAMPTZ,
          task_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_row_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_tasks_search_status
        ON forensics_search_tasks (search_id, status, submitted_at)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_tasks_processor_job
        ON forensics_search_tasks (processor_job_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_tasks_person_id
        ON forensics_search_tasks (person_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_search_results (
          result_row_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT NOT NULL REFERENCES forensics_search_tasks(task_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          sort_index INTEGER NOT NULL,
          result_id TEXT,
          captured_at_text TEXT,
          camera_id TEXT,
          result_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_search_results_search_task
        ON forensics_search_results (search_id, task_id, sort_index)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_results (
          result_row_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT NOT NULL REFERENCES forensics_search_tasks(task_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          sort_index INTEGER NOT NULL,
          result_id TEXT,
          captured_at_text TEXT,
          camera_id TEXT,
          callback_event_id TEXT,
          result_payload_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_results_search_id
        ON forensics_results (search_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_results_task_id
        ON forensics_results (task_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_results_person_id
        ON forensics_results (person_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_dispatch_outbox (
          outbox_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT NOT NULL UNIQUE REFERENCES forensics_search_tasks(task_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'retry', 'accepted', 'dead')),
          attempt_count INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL,
          next_attempt_at TIMESTAMPTZ NOT NULL,
          lease_until TIMESTAMPTZ,
          last_attempt_at TIMESTAMPTZ,
          accepted_at TIMESTAMPTZ,
          completed_at TIMESTAMPTZ,
          external_job_id TEXT,
          last_error TEXT,
          request_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_dispatch_outbox_due
        ON forensics_dispatch_outbox (status, next_attempt_at, lease_until)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_dispatch_attempts (
          outbox_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT NOT NULL UNIQUE REFERENCES forensics_search_tasks(task_id) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'retry', 'accepted', 'dead')),
          attempt_count INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL,
          next_attempt_at TIMESTAMPTZ NOT NULL,
          lease_until TIMESTAMPTZ,
          last_attempt_at TIMESTAMPTZ,
          accepted_at TIMESTAMPTZ,
          completed_at TIMESTAMPTZ,
          external_job_id TEXT,
          last_error TEXT,
          request_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_dispatch_attempts_due
        ON forensics_dispatch_attempts (status, next_attempt_at, lease_until)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_dispatch_attempts_person_id
        ON forensics_dispatch_attempts (person_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_callback_events (
          event_id TEXT PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT NOT NULL,
          tenant_id TEXT NOT NULL,
          processor_job_id TEXT,
          callback_status TEXT NOT NULL CHECK (callback_status IN ('queued', 'running', 'done', 'error')),
          dedupe_key TEXT,
          received_at TIMESTAMPTZ NOT NULL,
          processed_at TIMESTAMPTZ,
          event_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_callback_events_search_task
        ON forensics_callback_events (search_id, task_id, received_at DESC)
      `,
      `
        CREATE UNIQUE INDEX IF NOT EXISTS idx_forensics_callback_events_dedupe
        ON forensics_callback_events (search_id, dedupe_key)
        WHERE dedupe_key IS NOT NULL
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_evidence_artifacts (
          evidence_artifact_id UUID PRIMARY KEY,
          search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT,
          result_row_id UUID,
          tenant_id TEXT NOT NULL,
          person_id TEXT,
          evidence_kind TEXT NOT NULL,
          evidence_key TEXT NOT NULL,
          evidence_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_evidence_artifacts_search
        ON forensics_evidence_artifacts (search_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_evidence_artifacts_task
        ON forensics_evidence_artifacts (task_id)
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_evidence_artifacts_person
        ON forensics_evidence_artifacts (person_id)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_audit_entries (
          audit_id UUID PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          search_id TEXT REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT,
          actor_id TEXT,
          actor_type TEXT NOT NULL,
          event_type TEXT NOT NULL,
          detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_audit_entries_search_created
        ON forensics_audit_entries (tenant_id, search_id, created_at DESC)
      `,
      `
        CREATE TABLE IF NOT EXISTS forensics_audit_events (
          audit_id UUID PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          search_id TEXT REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
          task_id TEXT,
          actor_id TEXT,
          actor_type TEXT NOT NULL,
          event_type TEXT NOT NULL,
          detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      `
        CREATE INDEX IF NOT EXISTS idx_forensics_audit_events_search_created
        ON forensics_audit_events (tenant_id, search_id, created_at DESC)
      `,
    ],
  },
];

export const FORENSICS_MIGRATIONS = FORENSICS_DB_MIGRATIONS.map((migration) => ({
  id: migration.id,
  name: migration.id,
  up: migration.statements.join(';\n'),
  down: '',
  checksum: migration.id,
}));

export function getForensicsMigrations() {
  return FORENSICS_MIGRATIONS;
}
