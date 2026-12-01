-- Run independently of transactions before enabling the Policy Audit cleanup worker.
CREATE INDEX CONCURRENTLY IF NOT EXISTS policy_audit_entries_expiry_idx
  ON policy_audit_entries (expires_at, id);
