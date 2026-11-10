export type ForensicsMigration = {
  id: string;
  statements: string[];
};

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

// Generic requests live with the existing provider-job owner. Legacy person-search FKs remain intact.
FORENSICS_DB_MIGRATIONS.push({
  id: '20260911_forensics_ai_inbox_v1',
  statements: [
    `CREATE TABLE IF NOT EXISTS forensics_ai_tenant_fences (
      tenant_hash TEXT PRIMARY KEY, fenced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS forensics_ai_jobs (
      tenant_id TEXT NOT NULL, job_id TEXT NOT NULL, request_id TEXT NOT NULL,
      service_client_id TEXT NOT NULL, connector_agent_id TEXT NOT NULL, association_version BIGINT NOT NULL,
      capability TEXT NOT NULL, camera_ref TEXT NOT NULL, scope_ref TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued','leased','accepted','running','completed','rejected','cancelled','expired')),
      priority INTEGER NOT NULL, deadline_at TIMESTAMPTZ NOT NULL,
      request_json JSONB NOT NULL, request_hash TEXT NOT NULL,
      lease_hash TEXT, lease_epoch INTEGER NOT NULL DEFAULT 0, lease_until TIMESTAMPTZ,
      installation_ref TEXT, session_epoch BIGINT, rejection_reason TEXT,
      result_id TEXT, result_hash TEXT, result_json JSONB,
      application_state TEXT CHECK(application_state IN ('pending','applied','unavailable')),
      created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id,job_id), UNIQUE (tenant_id,request_id), UNIQUE(tenant_id,result_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_forensics_ai_jobs_ready ON forensics_ai_jobs
      (tenant_id,service_client_id,association_version,capability,status,priority DESC,created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_forensics_ai_jobs_lease ON forensics_ai_jobs (status,lease_until,deadline_at)`,
    `CREATE INDEX IF NOT EXISTS idx_forensics_ai_jobs_results ON forensics_ai_jobs (application_state,updated_at)
      WHERE application_state='pending'`,
    `CREATE TABLE IF NOT EXISTS forensics_ai_notices (
      notice_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, service_client_id TEXT NOT NULL,
      connector_agent_id TEXT NOT NULL, association_version BIGINT NOT NULL, notice_json JSONB NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','retry','publishing','published','unavailable')),
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TIMESTAMPTZ NOT NULL,
      publication_token TEXT, publication_lease_until TIMESTAMPTZ, published_at TIMESTAMPTZ
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_forensics_ai_notices_coalesce ON forensics_ai_notices
      (tenant_id,service_client_id,connector_agent_id,association_version) WHERE status='pending'`,
    `CREATE INDEX IF NOT EXISTS idx_forensics_ai_notices_due ON forensics_ai_notices
      (status,next_attempt_at,publication_lease_until)`,
  ],
});

FORENSICS_DB_MIGRATIONS.push({
  id: '20261001_forensics_ai_execution_config_v1',
  statements: [
    `CREATE TABLE IF NOT EXISTS forensics_ai_execution_configurations (
      tenant_id TEXT NOT NULL,
      service_client_id TEXT NOT NULL,
      revision BIGINT NOT NULL CHECK (revision > 0),
      state TEXT NOT NULL CHECK (state IN ('active','disabled','revoked')),
      mode TEXT NOT NULL CHECK (mode IN ('live','mock')),
      recipe_ref TEXT NOT NULL,
      provider_ref TEXT NOT NULL,
      model_ref TEXT NOT NULL,
      actor_sub TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id, service_client_id, revision)
    )`,
  ],
});

FORENSICS_DB_MIGRATIONS.push({
  id: '20261002_forensics_retry_receipts_v1',
  statements: [
    `ALTER TABLE forensics_searches ADD COLUMN IF NOT EXISTS predecessor_search_id TEXT`,
    `CREATE TABLE IF NOT EXISTS forensics_retry_receipts (
      tenant_id TEXT NOT NULL,
      predecessor_search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
      retry_key TEXT NOT NULL,
      actor_sub TEXT NOT NULL,
      search_id TEXT NOT NULL REFERENCES forensics_searches(search_id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id, predecessor_search_id, retry_key)
    )`,
  ],
});

// Retained private recovery facts share the existing permanent tenant purge fence.
// This journal deliberately survives search/task cascades and contains no upload bearer URI.
FORENSICS_DB_MIGRATIONS.push({
  id: '20261109_forensics_native_disposition_journal_v1',
  statements: [
    `ALTER TABLE forensics_ai_tenant_fences ADD COLUMN IF NOT EXISTS native_disposition_journal JSONB NOT NULL DEFAULT '{}'::jsonb`,
  ],
});

FORENSICS_DB_MIGRATIONS.push({
  id: '20261110_forensics_photo_subjects_v1',
  statements: [
    `CREATE TABLE IF NOT EXISTS forensics_photo_subjects (
      tenant_id TEXT NOT NULL, subject_ref TEXT NOT NULL, request_id TEXT NOT NULL,
      actor_id TEXT NOT NULL, record_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (tenant_id, subject_ref), UNIQUE (tenant_id, request_id)
    )`,
    `CREATE TABLE IF NOT EXISTS forensics_photo_policies (
      tenant_id TEXT NOT NULL, revision BIGINT NOT NULL CHECK (revision > 0),
      config_json JSONB NOT NULL, actor_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (tenant_id, revision)
    )`,
  ],
});

// Existing Watchlist rows remain person-bound. Photo rows carry a distinct subject
// reference and never manufacture a Watchlist identity.
FORENSICS_DB_MIGRATIONS.push({
  id: '20261110_forensics_photo_dispatch_subject_v1',
  statements: [
    `ALTER TABLE forensics_ai_execution_configurations ADD COLUMN IF NOT EXISTS photo_subject_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE forensics_ai_execution_configurations ADD COLUMN IF NOT EXISTS photo_max_runtime_ms INTEGER CHECK (photo_max_runtime_ms BETWEEN 1 AND 3600000)`,
    ...['forensics_search_tasks', 'forensics_search_results', 'forensics_results',
      'forensics_dispatch_outbox', 'forensics_dispatch_attempts']
      .flatMap(table => [
        `ALTER TABLE ${table} ALTER COLUMN person_id DROP NOT NULL`,
        `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS subject_ref TEXT`,
        `ALTER TABLE ${table} ADD CONSTRAINT ${table}_subject_exactly_one CHECK ((person_id IS NULL) <> (subject_ref IS NULL))`,
      ]),
    // Existing evidence permits unbound legacy rows; preserve those for purge reconciliation.
    `ALTER TABLE forensics_evidence_artifacts ADD COLUMN IF NOT EXISTS subject_ref TEXT`,
    `ALTER TABLE forensics_evidence_artifacts ADD CONSTRAINT forensics_evidence_artifacts_subject_at_most_one CHECK (person_id IS NULL OR subject_ref IS NULL)`,
  ],
});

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
