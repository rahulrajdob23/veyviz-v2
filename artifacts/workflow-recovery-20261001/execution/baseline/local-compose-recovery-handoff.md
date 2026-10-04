# Current-source local Compose recovery

Configuration reconciliation only, captured 2026-10-02. No image build, container start, deployment, or message send was performed by this lane. The sanitized resolved proof is `local-compose-recovery-proof.json`; the full resolved Compose model is deliberately never saved or printed.

The profile layers the canonical `docker-compose.vm.yml`, existing local port override, existing safe sender/egress override, and task-owned `compose.current.override.yml`. It preserves original services and adds actual IAM, Forensics dependency facade, policy-audit, device-identity, and native LPR entry points from their existing Dockerfiles. Policy-audit and device-identity each receive an isolated local PostgreSQL database and current TLS SANs. New credentials are ephemeral inherited process environment values; the historical v1 env file stays in its original location. No credential file is copied. Local service-owned Mongo URIs explicitly address isolated workflow-recovery databases on the local TLS replica set; they do not reuse a generic authority or the historical service database names.

The current overlay restores the complete core gateway route groups that the original local override narrowed, removes the absent Tailscale socket with Compose `!override`, and sets Caddy's existing issuer directive to `issuer internal`. Optional host-dependent runtime-config-refresher, Promtail, and the Forensics mock processor remain present behind `recovery-optional-host-integrations`. The existing telemetry-trimmer profile is retained. Do not activate those profiles until their bind mounts and workflow scope are ready.

PKI jobs remain on their original credential-free default network, allowing their existing Alpine package installation. Application owners remain on the internal hub. `local-pki-init.sh` derives directly from the existing PKI source, adding current owner/database SANs and matching private-key ownership to the current runner UIDs; keys remain mode 0640. The added database startup script reuses the existing Forensics PostgreSQL TLS script with only the certificate stem selected by an allowlisted service environment value. The existing Forensics facade entry point uses authenticated JWT plaintext TCP7011, as the current Helm contract does; the owner and its outbound IAM/topology/watchlist/recordings/device-identity dependencies use current TLS. The overlay does not invent a new facade wire protocol.

Device schema startup calls the existing `applyDeviceIdentitySchema` helper with both existing SQL migrations, then independently reads the resulting table names; successful completion is required before the actual device owner starts. It uses process environment authority without writing a credential file. No historical identity rows are imported into these fresh local databases. Policy-audit runs its existing `onModuleInit` schema initializer; IAM waits for its real healthy listener. Actual DDL/startup success remains a runtime proof gate. The local PostgreSQL containers follow the existing local Forensics pattern with the declared application role also used as the initial database role; this does not prove a separate restricted migration-role boundary.

## Parent-controlled serial commands

Run from the repository root in one parent-controlled PowerShell 7 process, retaining the same token/password environment through build, startup, and verification. Dot-sourcing the environment helper does not start anything:

```powershell
. ./artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-env.ps1
rtk proxy node artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-validate.cjs
if ($LASTEXITCODE -ne 0) { throw 'Recovery Compose validation failed' }
$recoveryProof = Get-Content artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-proof.json -Raw | ConvertFrom-Json
foreach ($recoveryBuildService in $recoveryProof.serialBuildServices) {
  rtk proxy docker compose @recoveryComposeArgs build $recoveryBuildService
  if ($LASTEXITCODE -ne 0) { throw "Serial image build failed: $recoveryBuildService" }
}
```

The parent must separately approve resource readiness before runtime startup. After that gate, use the existing canonical verifier with all four files and `-NoBuild`, so the already completed serial builds are not repeated concurrently:

```powershell
pnpm run release:docker:verify -- -EnvFile $env:COMPOSE_ENV_FILE -ComposeFiles ($recoveryComposeFiles -join ',') -BaseUrl https://hub.localtest.me -DefaultTenant demo -NoBuild
```

That command calls the existing `tools/release/deploy-verify.ps1` and starts the selected active Compose services with `up -d`, then executes readiness, runtime security/SLO, and Web release-signoff checks. It inherits `COMPOSE_PROJECT_NAME=workflow-recovery-local`, `COMPOSE_PARALLEL_LIMIT=1`, the historical env path, and the ephemeral tokens. The script captures evidence under `artifacts/releases`. A staged parent diagnostic start, if needed before the verifier, uses `rtk proxy docker compose @recoveryComposeArgs up -d --no-build <explicit services>`; no such command has been run here. Never print `docker compose config`, `docker inspect` environments, or the dot-sourced token values.

The single prepared wrapper performs configuration validation, optional serial builds, and that same canonical verifier in one process. Root may invoke it after its execution gate; this lane has not invoked it:

```powershell
. ./artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-verify.ps1 -Build
```

Dot-source from a retained parent PowerShell 7 session so the generated database passwords remain inherited for later retries. Starting a new shell without inheriting them generates different passwords, which will not match an already initialized persistent database volume. The helper does not recover lost credentials or delete/reinitialize existing volumes. This process-lifetime constraint follows the requested no-secret-file boundary.

## Concrete remaining gates

- Configuration includes 52 services, 48 active; active declared memory limits total 16,160MiB. This is a cap sum, not measured resident usage. Serial builds bound simultaneous image-build processes; root's actual runtime proof will establish startup and resource feasibility.
- IAM mutation paths await the actual PolicyAuditClient (`iam.service.ts:1076`, `tenant-role-bootstrap.service.ts:368`), and `demo-access-bootstrap` synchronizes roles/bindings. The actual audit owner is now configured as an IAM startup dependency. No audit response is mocked or bypassed; successful writes and durable audit rows still require runtime proof.
- The actual Forensics facade routes `integration.subscription.active` and AI worker/request/notice authorization to device identity (`dependency-facade.service.ts:141`, `:154`, `:163`, `:206`). The actual owner, private database, local machine CA, and schema job are now configured. Assigned processor/AI authorization still requires actual fixture creation and runtime proof.
- Tenancy is intentionally an optional IAM provider when no `TENANCY_SERVICE_HOST` exists (`iam.module.ts:89`; `tenancy-entitlements.client.ts:161`); the overlay keeps it unconfigured. Entitlement-dependent workflow success is not claimed.
- Native LPR is now present and its actual wire/database/summary-consumer chain is configured. See `local-compose-recovery-lpr-owner-trace.md`: native owner data and Analytics summary facts are separate stores. Gateway, mobile, and Reports native workflows require actual fixture/readback proof; no data is copied into Analytics compatibility collections.
- Application hub egress is disabled, containing the imported Keycloak SMTP configuration and all external senders. GCS/media integrations requiring external routes cannot complete here. Alerts/reports provider flags are explicitly disabled and direct plus file credential overrides are blank. Forensics processor dispatch is explicitly unconfigured; neither an external processor nor a product-response mock is substituted.
- The canonical Web release-signoff package script invokes `playwright` by binary name. The installed package module is present, but root previously observed missing package bins. If that host binary remains unavailable, preserve the canonical verifier failure and separately run the same suites via the installed module CLI; do not claim a separate run makes the canonical command pass. No dependency restore was performed here.

Previously frozen Drawing/source and real owner TCP/Mongo proof remains separate from this configuration-only result. A local runtime pass will not establish a repaired staging deployment or an external AI worker application.
