# Post-RCA Production Readiness Execution Plan

**Goal:** Define the gated path after RCA acceptance so the team knows what is safe to do next, what remains blocked, and what evidence is required before production activation.

**Architecture:** Keep current public runtime boundaries stable while product proof and deployment proof are completed. Cloud Build, Terraform, and Helm remain the only approved deployment path; this plan does not approve any runtime mutation.

**Tech Stack:** Veyviz Hub monorepo, GKE, Cloud Build, Artifact Registry image digests, Terraform, Helm, GCS, SMTP/provider integrations, Operations Ledger, Analytics, LPR/LNPR, Alerts, Reports, Forensics, and multi-tenant UI/API proof.

This document is planning only. It must not be treated as merge approval, deployment approval, production certification, or authorization to mutate live resources.

Grounding inputs:

- `docs/architecture/product-readiness-rca-vendor-redis-tenant-proof.md`
- `docs/architecture/product-production-readiness-gap-grounding.md`
- `docs/product-readiness/product-readiness-final-verification.md`
- `docs/production-gke-terraform-helm-test-matrix.md`

## 1. RCA Acceptance Summary

RCA commit: `b7fafd4a3b477650d430f6dab39e5d1ccf239962`.

The RCA is accepted as a source-only guardrail. That means the team accepts the RCA's explanation of the known proof gaps, recurring failure modes, and rules for avoiding false production-readiness claims.

The RCA does not approve merge. The branch still requires normal source review, validation, and final go/no-go review before it can be merged into `codex/full-architecture-integration`.

The RCA does not approve deployment. No Cloud Build submit, Terraform apply, Helm install/upgrade, kubectl mutation, Docker build/push, DB migration, Secret Manager mutation, GCS mutation, or live data mutation is authorized by accepting the RCA.

The RCA does not certify production readiness. It is a guardrail document that explains why mock proof, source proof, route proof, and partial live proof must not be collapsed into a production-ready claim.

Acceptance gate:

- Product owner accepts the RCA as the current source of truth for readiness gaps.
- Platform/SRE accepts the deployment-safety restrictions in this plan.
- Codex/source confirms no runtime mutation was performed while producing this plan.

## 2. Current Product State

Product source readiness improved. The current branch includes meaningful source-side work across Analytics queue breaches, alert AI-rule provenance, LPR visit decisions, Operations Ledger envelopes/idempotency/dead letters, Reports queue-breach facts, and Forensics disabled-processor truthfulness.

Architecture grounding improved. The branch now distinguishes current compatibility runtime from deferred service ownership. In particular, public LPR paths remain analytics compatibility paths and native `lpr-service` remains future-readiness scaffolding unless an ADR-approved cutover happens later.

Deployment readiness is not green. Helm render/lint and placeholder validation are useful, but production digest readiness is still blocked until Cloud Build produces immutable image digests and Helm values pin workload images to `image@sha256` references. Terraform deployment readiness is also not green until backend, state, project, workspace, and tfvars are verified and a clean reviewed plan shows no surprise destroys.

Production activation is not approved. Mock/browser/source proof can support UAT planning, but production activation still requires deployment proof, provider proof, operations proof, multi-tenant proof, rollback proof, and explicit approval.

Plain-English status:

- The product is closer to being provable.
- The plan for proving it is clearer.
- The deployment path is not safe to run until its inputs are safe.
- Production remains off until the gates below are passed.

## 3. Deployment-Safety Gates

These gates must pass before any production rollout is attempted. A failure in any gate stops deployment and sends the work back to source/config repair.

| Gate                                                          | Required proof                                                                                                                                 | Pass condition                                                                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud Build immutable image digests                           | Cloud Build output or approved external mirror evidence for every image in the release                                                         | Every deployable image has an immutable Artifact Registry `@sha256` digest, provenance evidence, and no mutable/scaffold tag is used as the release input                                       |
| Helm image values pinned to image@sha256                      | Generated Helm image values file from digest evidence                                                                                          | Every workload image renders as `repository@sha256:<digest>` or equivalent immutable image reference; no tag-only image remains                                                                 |
| Helm strict production digest validation                      | Production Helm validation command with strict digest mode enabled                                                                             | `--require-digests` and placeholder rejection both pass; scaffold/mutable image refs fail closed                                                                                                |
| Terraform backend/state/project/workspace/tfvars verification | Operator-captured command log showing the backend, remote state, GCP project, workspace, and tfvars used                                       | The plan is run against the approved production backend/state/project/workspace/tfvars, not a local or stale context                                                                            |
| Clean Terraform plan with no surprise destroys                | Reviewed `terraform plan` artifact                                                                                                             | Plan has no unapproved destroys/replacements, no project mismatch, and only expected create/update changes; any destroy must be explicitly named, justified, and approved before apply          |
| Rollback artifact capture                                     | Pre-rollout Helm release values, previous image digests, Terraform plan/apply logs, and restore/rollback commands stored in an artifact folder | The team can restore the prior Helm release/image pins and knows which Terraform changes were applied                                                                                           |
| No direct kubectl mutation                                    | Command log and operator attestation                                                                                                           | No `kubectl apply`, `kubectl edit`, `kubectl patch`, `kubectl delete`, direct pod exec mutation, live ConfigMap/Secret edit, or manual container change is used to deploy or repair the release |

The safe interpretation of the current state is: Helm/Terraform/Cloud Build path is not safe to run yet. Helm production digest validation still rejects mutable or scaffold image references until Cloud Build produces immutable `@sha256` inputs. Terraform is unsafe to apply if the reviewed plan shows destructive drift, project mismatch, or unexplained add/destroy counts.

## 4. P0 Product-Proof Chains

P0 product proof must use API and UI flows with approved mock data first, then live/provider proof only where explicitly approved. Each chain must include tenant A success, tenant B isolation or denial, role/permission expectations, evidence artifact paths, and a clear pass/fail result.

### Queue Rule -> Alert -> Analytics Queue Breach -> Operations Ledger -> Resolved -> Report

Proof chain:

1. Create or seed a queue rule with site, floor, zone, camera, rule intent, rule ID, geometry ID, calibration version, and date range.
2. Ingest mock AI-rule measurement data that breaches the queue threshold.
3. Prove the alert appears with AI-rule provenance in alert detail and export.
4. Prove Analytics shows the queue breach in the selected range with matching filters.
5. Prove Operations Ledger records the exception with actor/system provenance and evidence.
6. Resolve the alert or ledger item through the approved UI/API action.
7. Generate a report and prove the queue breach, provenance, decision/resolution, and timestamps appear.

Exit gate: the same proof token appears in alert detail, Analytics, Ledger, and report for tenant A, and is absent or forbidden for tenant B.

### LPR Plate -> Policy -> Visit Session -> Visit Decision -> Ledger -> Report/Export

Proof chain:

1. Seed a tenant-scoped plate and vehicle policy without mutating another tenant.
2. Ingest an LPR recognition for the scoped camera/site/zone.
3. Prove a visit session is created and the policy is applied.
4. Record each supported visit decision path as applicable: `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, and `resolved`.
5. Prove one-time visit decisions do not mutate the global vehicle policy.
6. Prove policy updates are permission-gated and available only where `lpr.policies.write` is allowed.
7. Prove Operations Ledger shows actor, time, decision, reason, evidence, plate, camera, and visit ID.
8. Prove report/export includes the visit, policy, decision history, and ledger linkage.

Exit gate: the product can explain what happened to the plate, why, who decided, what policy remained unchanged or changed, and where the evidence is stored.

### Alert Media Upload URL -> GCS Upload -> Alert Ingest -> Signed Read Preview

Proof chain:

1. Request an alert media upload URL through the approved API path.
2. Upload image/video media to GCS using the short-lived upload URL.
3. Ingest alert metadata with the returned bucket/object key, tenant, camera, rule, and evidence context.
4. Open alert detail and prove the UI receives a signed read preview URL.
5. Prove signed URL expiry by checking the URL cannot be reused after expiry.
6. Prove tenant isolation by denying tenant B access to tenant A media.

Exit gate: no public GCS object exposure is required, preview works for an authorized user, expired URLs fail, and cross-tenant access fails.

### Report Generation -> GCS Artifact -> SMTP Preflight -> Delivery Evidence

Proof chain:

1. Generate a report from tenant-scoped mock data.
2. Prove the PDF or report artifact is written to the expected GCS bucket/object path.
3. Run SMTP preflight without sending if the provider mode supports it.
4. Send a controlled delivery canary only after provider owner approval.
5. Capture provider message ID or explicit delivery artifact where available.
6. Prove report history/status in the product reflects generation and delivery state.

Exit gate: GCS generation, signed artifact readback, SMTP/provider readiness, and delivery evidence are separate evidence rows. A GCS success cannot be used as SMTP success.

### Webhook Mock Proof -> Live Receiver Proof Or No-Push Decision

Proof chain:

1. Run local/mock webhook proof for envelope shape, tenant header/body match, HMAC/signature, redirect refusal, and no secret leakage.
2. If production push is required, send a controlled live canary to the receiver owner.
3. Capture receiver-side HTTP status, request ID, signature validation result, tenant validation result, and receiver artifact.
4. If topology push is not required, capture a written no-push decision from the product owner and webhook receiver owner.

Exit gate: mock proof can prove Veyviz envelope construction only. Production provider readiness requires live receiver acceptance or an explicit no-push decision.

### Forensics Disabled Proof Now, Live Processor Canary Later

Proof chain now:

1. Prove API and UI truthfully report `processor_disabled` or equivalent disabled/not-configured state.
2. Prove no external processor job is created while disabled.
3. Prove the user sees honest job/status language instead of fake AI success.

Proof chain later:

1. Approve real processor URL, allowlist, Secret-backed token source, and callback service-client identity.
2. Deploy those inputs only through the approved Helm/Secret Manager path.
3. Run a live processor canary that creates a job, sends the processor request, receives a callback, stores results, and shows metrics/log evidence.

Exit gate: disabled mode is acceptable as disabled proof. Live processor production claims require a later canary.

## 5. P0 Operational Proof

P0 operational proof is required before production activation. It may run after deployment inputs are safe and before final production approval.

| Proof                                     | Required evidence                                                                                                                                          | Pass condition                                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Backup proof                              | Backup job/logs for MongoDB, PostgreSQL/Cloud SQL, GCS, Secret Manager metadata where applicable, and any tenant-critical stores                           | Backups exist, are scoped, retained, and restorable without exposing secrets                                                 |
| Restore proof                             | Restore-to-staging or disposable restore target with tenant-scoped sample readbacks                                                                        | Restored data is readable for the right tenant and absent/denied for the wrong tenant                                        |
| Rollback proof                            | Helm rollback rehearsal or documented previous release restore using captured image digests and values; Terraform rollback notes for applied infra changes | Team can return to the prior known-good release without direct kubectl mutation                                              |
| Audit retention/tamper proof              | Ledger/audit retention settings, append-only or tamper-evident behavior proof, actor/time/action/evidence readback                                         | Critical decisions and evidence cannot be silently overwritten without trace                                                 |
| Signed URL expiry proof                   | Alert media, report artifact, recording, and forensics artifact signed URL expiry checks                                                                   | Authorized preview works before expiry, fails after expiry, and cannot cross tenants                                         |
| Tenant isolation proof                    | Multi-tenant API/UI matrix with tenant A success, tenant B denial/absence, and role-specific denials                                                       | Data, media, ledger rows, reports, LPR visits, alerts, settings, and integrations do not leak across tenants                 |
| Capacity/load proof or explicit pilot cap | Load/soak result for camera ingest, alerts, reports, uploads, and UI/API paths, or a written pilot cap                                                     | Either sustained load is proven, or production activation is explicitly limited to a low/no-usage pilot with capacity bounds |

## 6. P1 Hardening Backlog

P1 hardening starts only after P0 product and operational proof either pass or produce narrowly scoped blockers that are fixed first.

| Backlog item                                         | Why it matters                                                                                                             | Owner path                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Notification outbox/status/retry/provider message ID | Alert email/WhatsApp delivery should be durable, queryable, retryable, and auditable per recipient                         | Alerts/notifications source owner with provider owner |
| Report delivery outbox/status/retry                  | Report delivery should survive restarts/replicas and expose first-class delivery state                                     | Reports source owner with SMTP/provider owner         |
| Ledger durable event transport ADR                   | Ledger needs an approved durable event outbox/stream/topic and independent consumer plan                                   | Codex/source, Platform/SRE, Product owner             |
| Native LPR service ADR                               | Native `lpr-service` should not become authoritative without an ADR, compatibility plan, migration plan, and rollback plan | LPR/API Gateway/Analytics owners                      |
| Typed internal command contracts                     | String-command RPC should move toward typed/versioned contracts and contract tests                                         | API Gateway/contracts owners                          |
| Observability rollout                                | Provider, report, notification, forensics, LPR, queue, and ledger failure paths need logs/metrics/traces/SLOs              | Platform/SRE and service owners                       |
| Database ownership plan                              | Service-owned data authority, least-privilege credentials, restore ownership, and migration strategy remain transitional   | Platform data owner and service owners                |
| Watchlist/subscriber durability proof                | Watchlist and subscriber state must be durable outside Redis cache/projection paths                                        | Watchlist/integrations owners                         |

## 7. Owner Matrix

| Owner                  | Accountable for                                                                                                                                      | Must approve before production claim                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Codex/source           | Source changes, docs, tests, mock proof, architecture guardrails, no-service-extraction/no-DB-migration compliance                                   | Source gates, product proof implementation, and evidence references |
| Platform/SRE           | Cloud Build, Artifact Registry digests, Helm values, Terraform backend/state/project/workspace/tfvars, rollback artifacts, backup/restore/load proof | Deployment gates and operational gates                              |
| Product owner          | Readiness scope, UAT acceptance, no-push decisions, pilot cap, final go/no-go                                                                        | Product UAT gates and production activation approval                |
| AI vendor              | External AI ingest, Redis/MQTT/RTSP contract adherence, alert media flow, forensics processor if applicable                                          | Vendor-side proof and live processor canary readiness               |
| SMTP/provider owner    | SMTP auth/preflight, alert email, alert WhatsApp/Twilio, report delivery canary, provider message IDs                                                | Provider gates for notifications and reports                        |
| Webhook receiver owner | Watchlist/topology webhook receiver behavior, signature validation, tenant validation, receiver-side evidence, no-push decision if applicable        | Webhook live receiver proof or explicit deferral                    |

## 8. Do-Not-Do List

- No service extraction now.
- No DB migration now.
- No API Gateway public LPR switch.
- No direct kubectl mutation.
- No Terraform apply without clean reviewed plan.
- No Helm upgrade without digest-pinned images.
- No production claim from mock-only proof.
- No provider claim without live canary or explicit deferral.
- No Cloud Build run from this plan.
- No Docker build/push from this plan.
- No Secret Manager, GCS, DB, Kubernetes, DNS, or runtime config mutation from this plan.
- No merge claim from this plan.

## 9. Exit Criteria

Final go/no-go checklist:

| Gate group                     | Go criteria                                                                                                                                                                                                                                         | No-go criteria                                                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Source gates                   | Required tests pass; architecture guardrails pass; no public LPR native switch; no service extraction; no DB migration; docs match source behavior                                                                                                  | Tests fail, guardrails fail, source/doc mismatch, or branch contains unapproved boundary/database changes                              |
| Deployment gates               | Cloud Build digests exist; Helm values use `image@sha256`; strict Helm production digest validation passes; Terraform backend/state/project/workspace/tfvars are verified; Terraform plan has no surprise destroys; rollback artifacts are captured | Mutable/scaffold image refs, failed strict digest validation, project/state mismatch, unexplained destroys, or missing rollback inputs |
| Product UAT gates              | P0 product-proof chains pass for approved tenants/roles/mock data and include UI/API evidence plus cross-tenant denial/absence                                                                                                                      | Any required chain is unrun, partial, mock-only where live/provider proof is required, or tenant isolation is not proven               |
| Provider gates                 | SMTP/report/email/WhatsApp/webhook/forensics provider claims have live canary evidence or explicit written deferral/no-push/disabled decision                                                                                                       | Provider behavior is claimed from mock-only proof or missing receiver/provider evidence                                                |
| Operations gates               | Backup, restore, rollback, audit retention/tamper, signed URL expiry, tenant isolation, and capacity/load or pilot cap are proven                                                                                                                   | Operational proof is missing, stale, scoped to one tenant only, or cannot be repeated                                                  |
| Production activation approval | Product owner, Platform/SRE, and relevant provider/receiver owners sign off on the evidence package and activation scope                                                                                                                            | Any owner with required accountability withholds approval or evidence is incomplete                                                    |

Production activation is approved only when every go criterion above is satisfied or explicitly deferred by the accountable owner with the production scope reduced to match the deferral.

## 10. Execution Order

The execution order is fixed:

1. Accept RCA.
2. Create execution plan.
3. Make deployment inputs safe.
4. Run P0 product proof.
5. Run P0 operational proof.
6. Fix only blockers found by proof.
7. Then start P1 architecture hardening.

Next recommended execution gate: make deployment inputs safe. That means producing immutable Cloud Build image digests, regenerating Helm image values pinned to `image@sha256`, proving strict Helm production digest validation, verifying Terraform backend/state/project/workspace/tfvars, and producing a clean reviewed Terraform plan with no surprise destroys before any deployment request is considered.
