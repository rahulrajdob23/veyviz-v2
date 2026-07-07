# Redis Auth Split Handoff - 2026-05-04

## Status

Code/package ready for review.

Not production deployed.

## User Approval Boundary

- Production deploy: blocked pending Rahul approval.
- Further testing: blocked pending Rahul approval.
- Live Redis census/trim: blocked pending Rahul approval and server access.
- No production Redis mutation was run.
- No deploy command was run.

## What Changed

- Added a dedicated auth Redis client for web sessions.
- Moved `auth:session:v1:*` reads/writes off the shared web Redis client.
- Added `AUTH_REDIS_URL -> REDIS_AUTH_URL -> REDIS_URL` fallback.
- Added `redis-auth` to VM Compose with its own volume and healthcheck.
- Kept telemetry services on the existing Redis path.
- Made Redis maxmemory, maxmemory policy, and TLS cert paths env-driven.
- Raised telemetry Redis defaults from the inherited 64 MiB setting to a
  512 MiB maxmemory / 768 MiB container limit ballpark for five documented
  streams at `MAXLEN ~ 20000`. Auth Redis uses a separate 128 MiB maxmemory /
  192 MiB container limit because it stores expiring session records rather
  than telemetry streams.
- Added dry-run-safe telemetry trim tooling.
- Added Redis memory check tooling.
- Updated Redis producer docs so Redis is described as live buffer and Mongo as
  history.

## Known Follow-Ups

### Production Deploy Access

Observed:

- VM is running.
- Public SSH times out.
- IAP tunnel path is blocked because the IAP API is disabled.

Needed after Rahul approval:

- Confirm VM external IP, firewall, and SSH port path, or enable an approved IAP
  TCP forwarding path.
- Then run the read-only Redis census.
- Then deploy `redis-auth` and `web` only.

### Broad Env File Hardening

The VM Compose stack broadly injects `env_file` into many services.
`AUTH_REDIS_URL` can appear in non-web container environments even though only
web auth code and Redis memory tooling read it.

Future hardening should move auth Redis credentials to web-only service
environment or secrets instead of broad env file injection.

## Explicitly Not Done

- No live `XTRIM`.
- No live `DEL`.
- No live `FLUSH*`.
- No live `CONFIG SET`.
- No live Redis memory policy change.
- No production deployment.
- No further test runs after Rahul's approval boundary.
