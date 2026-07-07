# Support Access Policy

## Principles

1. No direct database access for customer support users.
2. All support actions must use authenticated admin tooling flows.
3. User impersonation is allowed only through explicit, auditable break-glass workflow.

## Mandatory Controls

1. Require privileged role + justification ticket for impersonation.
2. Enforce time-bounded impersonation sessions with automatic expiry.
3. Emit immutable policy audit records for all support operations.
4. Block support impersonation when session revocation is active.

## Required Audit Events

1. Authentication success/failure and session revocation.
2. RBAC decision events (allow/deny) for sensitive endpoints.
3. IAM role/binding/revocation changes.
4. Admin configuration changes (security flags, tenant settings).
5. Device certificate operations (`device.csr`, `device.rotate-cert`).
6. Backup and restore execution start/finish and verification result.
7. DR drill execution and measured RPO/RTO output.
