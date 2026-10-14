---
name: veyviz-integration-intake
description: Scope a Veyviz product feature, external integration, migration, or architectural change before implementation. Use when a request can affect business workflows, services, tenants, APIs, workers, providers, media, or deployment behavior.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Integration Intake

Turn a request into an implementable, tenant-safe product brief before editing code.

## Read First

Read `context/CURRENT_TASK.md`, the current hard-gate artifact, the applicable RCA entries, and the relevant feature/domain documentation. Treat old closure artifacts as historical evidence, not current truth.

## Workflow

1. State the business actor, trigger, expected outcome, and operator-visible proof.
2. Draw the shortest end-to-end flow: caller, gateway, owner service, durable path, worker/provider, and UI/report readback.
3. Inventory affected public APIs, internal commands, collections, streams, service accounts, Helm values, Terraform resources, and roles.
4. Assign one authoritative owner for each decision and stored fact. Flag gateway, topology, analytics, or shared-database ownership expansion.
5. Route only required focused skills. Use the orchestrator for multi-domain or deployed work.
6. Write acceptance criteria as observable outcomes, including wrong-tenant behavior and rollback condition.

## Required Output

Return `Intent`, `Scope`, `Business flow`, `Owner map`, `Contracts changed`, `Focused tests`, `Runtime proof`, `Risks`, `Rollback`, and `Blockers`.

## Guardrails

- Do not accept a UI mock as proof of a persisted or downstream result.
- Do not introduce a direct gateway-to-database or gateway-owned business-state path.
- Do not hardcode a tenant, camera, provider, or secret value to close one test.
- Do not claim production readiness from mock-only evidence.
