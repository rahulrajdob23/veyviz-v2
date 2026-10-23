---
name: veyviz-integration-orchestrator
description: Orchestrate a Veyviz product feature, external integration, migration, service extraction, or production closure across the required business, identity, contract, media, stream, provider, and runtime skills. Use when a change spans more than one Veyviz bounded context or needs deployment and proof.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Integration Orchestrator

Route an integration through the smallest complete set of focused skills.

## Read First

Read `references/recurrence-rules.md`, current task state, the current hard-gate artifact, and relevant RCA entries. Do not rely on an old PASS or deployment revision.

## Route The Work

1. Start with `veyviz-integration-intake`.
2. Add `veyviz-tenant-identity-contract` for tenant, identity, camera, ingest, connector, or role paths.
3. Add `veyviz-contracts-and-boundaries` for public/internal API, owner, persistence, topology, gateway, LPR, Ledger, or service split work.
4. Add `veyviz-business-event-chain` for a business fact, alert, analytics, Ledger, report, Watchlist, LPR, or Forensics outcome.
5. Add `veyviz-media-security` for upload, media artifact, preview, recording, report attachment, or evidence link work.
6. Add `veyviz-stream-connector` for connector, MQTT, live state, RTSP, SD, HD_AI, or edge capacity work.
7. Add `veyviz-provider-and-secret-contract` for vendors, service clients, providers, webhooks, Secret Manager, or delivery work.
8. Add `veyviz-runtime-and-production-proof` for runtime configuration, deployment, live proof, rollback, or production status.

## Parallelism

Split only by bounded context with disjoint write ownership. Give each worker a mini-plan, risks, owned files, focused tests, deployment effect, rollback effect, and completion artifact. Merge focused lanes before broader regression or deployment.

## Completion Gate

Return `COMPLETE` only when the relevant source, focused tests, deployment, runtime behavior, UI/API behavior, tenant-negative/security checks, and evidence artifacts are green. Return `COMPLETE_WITH_BLOCKERS` or `BLOCKED` with owner, evidence, and next action otherwise.
