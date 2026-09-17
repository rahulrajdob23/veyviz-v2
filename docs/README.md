# Documentation Map

Use this file as the starting point for the maintained docs in this repo.

## Operator entry points

Three journeys, one canonical document each. Read the whole document before
running anything; no journey authorizes a rollout on its own.

| Journey                                                | Start here                                                               | What it produces                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Stand up the product in a GCP project                  | `product-readiness/veyviz-product-greenfield-deployment-runbook.md`      | A running Veyviz cell: project, Terraform state, GKE, signed images, Helm release, DNS, TLS, proof |
| Add a customer tenant to an existing cell              | `operations/hosted-tenant-provisioning-handbook.md`                      | A tenant workspace: Keycloak realm, generated credentials, IAM, catalogue entry, login proof       |
| Move to a brand new GCP account with no migrated state | `product-readiness/new-gcp-account-buildout-and-site-cutover-runbook.md` | Fresh identities, re-enrolled connectors, and customer sites cut over one at a time                |

The third journey layers on the first two rather than replacing them: it covers
only what a fresh account with no inherited state needs — day-one inventory,
identity provisioning from nothing, per-site mTLS re-enrolment, the hostname
cutover, and a no-go checklist.

Order matters: a cell must exist and be proven before its first tenant is
provisioned. All three journeys drive the same orchestrator,
`tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`, which is PowerShell
and is exercised only on Windows.

Before running the first journey against a brand new project, read
`product-readiness/deployment-rca-2026-08.md`. It is the post-mortem of the
`veyviz-staging` greenfield install: ten things that stopped a FIRST install as
opposed to an upgrade, what each one does now instead, and the two that have no
code fix and need an operator rule instead.

Supporting material referenced by all three: `../context/RUNBOOK.md` (command
summary), `../AGENTS.md` (deployment authority and guardrails),
`../deploy/config/tenants/README.md` and `../deploy/terraform/README.md` (input
files).

## Canonical Docs

### Connector and stream architecture

- `ai-service-hub-integration-manual.md`
  - consolidated guide for AI services connecting to Hub RTSP, Redis, alerts, recordings, and topology APIs
- `ai-service-zero-to-live-checklist.md`
  - exact operator checklist for taking an AI service from zero to live feed
- `ai-service-occupancy-redis-contract.md`
  - contract for occupancy and people-count writes to `img:stream`
- `ai-service-redis-contract.md`
  - contract for perimeter and footfall analytics writes to Redis analytics streams
- `external-service-lpr-handoff.md`
  - exact vendor-facing handoff for live LPR recognition ingest over mTLS, including bootstrap, certificate creation, and the first visible product smoke test
- `external-service-forensics-handoff.md`
  - exact vendor-facing handoff for the live forensics processor path, including processor endpoint setup, callback certificate bootstrap, and the first callback smoke test
- `ai-hd-toggle-architecture.md`
  - source of truth for `sd`, `hd_ai`, `hd_source`, and `hd_hevc`
- `connector-pi-deployment-user-guide.md`
  - primary operator runbook for a new Raspberry Pi connector
- `connector-enterprise-bootstrap-checklist.md`
  - certificate bootstrap, enrollment package, and device identity lifecycle
- `agent-to-mediamtx-setup-manual.md`
  - RTSP publish paths, MediaMTX behavior, and connector-to-Hub media wiring
- `customer-connectivity-architecture-and-runbook.md`
  - when to use Tailscale versus customer-managed private networking

### Hub deployment

- `deploy-vm.md`
  - primary VM deployment and runtime update guide
- `platform-migration-change-report-2026-04.md`
  - migration-facing report of the codebase and runtime changes that Kubernetes and bare-metal packaging teams must preserve
- `end-to-end-operations-and-uat-guide.md`
  - single handover for operations setup, UAT, customization knobs, rollout decisions, and the real watchlist/forensics visibility model
- `ops-and-user-handover.md`
  - high-level architecture and ownership handover after the HD offload and VM hardening work
- `forensics-processor-integration-guide.md`
  - vendor-facing integration guide for the external forensics processor contract, callback identity, websocket update flow, and result visibility rules
- `user-guide-live-watchlist-forensics.md`
  - non-technical user guide for Live, Watchlist, and Forensics workflows, including who can see shared watchlist entries and search results

### Identity and machine access

- `iam-access-control-master-manual-human-style.md`
  - operator-facing explanation of roles, permissions, bindings, and scopes
- `iam-gcp-inspired-authorization-model.md`
  - implementation model and scope semantics
- `oidc-keycloak.md`
  - OIDC, token, and browser auth behavior
- `keycloak-admin-host-runbook.md`
  - how to reach and operate the private Keycloak admin host, including the refined Caddy outer-gate flow and console-entry-only protection

### Local validation harness

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\README.md`
  - entry point for the portable external-AI harness, script inventory, and run order
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run-manifest.json`
  - machine-readable inventory of the currently validated scripts
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run_full_e2e.py`
  - end-to-end local orchestrator for admin auth, bootstrap, GCS seeding, ingest, sync, mock processor, and UI smoke tests

## Notes

- `deployment-guide.md` is still kept because existing security and ASVS evidence files reference that exact path. Treat `deploy-vm.md` as the primary deployment guide for current work.
- Use `end-to-end-operations-and-uat-guide.md` when you want one document that explains what changed, how to operate it, how to test it, and what to customize per environment.
- The old Word copies of customer setup docs were removed. Use the Markdown guides in this folder instead so the repo has a single maintained source of truth.
