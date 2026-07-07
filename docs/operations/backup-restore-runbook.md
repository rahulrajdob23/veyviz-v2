# Backup and Restore Runbook

Last validated: March 5, 2026
Applies to: `docker-compose.vm.yml`

## 1) Objectives

1. Recover platform data without destructive blind resets.
2. Keep auditable backup artifacts for MongoDB, Keycloak Postgres, Redis, Loki, and MQTT state/PKI.
3. Validate restore with repeatable health checks.

Target posture:

1. RPO: 15 minutes (or better, based on backup schedule).
2. RTO: 60 minutes for full local stack recovery.

## 2) Data Sets and Method

1. MongoDB (`mongo`): logical compressed archive (`mongodump --archive --gzip`).
2. Keycloak Postgres (`keycloak-db`): compressed custom dump (`pg_dump -Fc`).
3. Redis (`redis`): `dump.rdb` snapshot.
4. Loki (`loki`): tarball snapshot of `/loki`.
5. MQTT broker state (`mqtt`): tarball snapshot of `/var/lib/vernemq`.
6. MQTT PKI (`mqtt`): tarball snapshot of `/vernemq/etc/certs`.
7. Metadata manifest: timestamp + source compose/env profile + SHA-256 checksums.

## 3) Security Controls

1. Backups must be encrypted at rest (storage-layer encryption minimum; app-layer encryption preferred).
2. Restrict read access to backup artifacts to operations/security administrators.
3. Store backups outside the primary VM/host lifecycle.
4. Keep retention policy explicit (example: 30 daily + 12 monthly).

## 4) Automation Scripts

1. Backup: `tools/scripts/backup-vm.ps1`
2. Restore: `tools/scripts/restore-vm.ps1`

Example backup:

```powershell
pwsh -File tools/scripts/backup-vm.ps1 -EnvFile .env.local.vm -ComposeFile docker-compose.vm.yml
```

Example restore:

```powershell
pwsh -File tools/scripts/restore-vm.ps1 -BackupDir .\backups\20260305-120000 -EnvFile .env.local.vm -ComposeFile docker-compose.vm.yml
```

## 5) Restore Verification Checklist

1. `https://hub.localtest.me/api/healthz` returns `200`.
2. Keycloak realm endpoint responds.
3. Login flow works and token minting works.
4. API reads return restored entities (sites/cameras/alerts sample set).
5. Websocket ticket mint and websocket connect succeed.
6. Loki labels API returns data for restored time range.
7. MQTT broker state files restored under `/var/lib/vernemq`.
8. MQTT PKI materials restored under `/vernemq/etc/certs`.

## 6) Operational Drill Cadence

1. Weekly backup integrity check (artifact readability).
2. Monthly restore drill in isolated environment.
3. Quarterly full failover simulation with documented evidence.

## 7) Prohibited Recovery Pattern

Do not treat `docker compose down -v` as a recovery method. It is destructive reset, not restore.
