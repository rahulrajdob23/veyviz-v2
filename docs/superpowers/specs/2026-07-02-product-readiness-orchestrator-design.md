# Product Readiness Orchestrator Design

Date: 2026-07-02

## Summary

This design turns the product-readiness request into a coordinated, additive
delivery program. It covers Drawing/AI Rules, Analytics, Alerts provenance, LPR
visit decisions and policy separation, Operations Ledger event contracts,
after-hours governance, Forensics UI truthfulness, and end-to-end UAT proof.

The first implementation step is documentation only. It creates the product
readiness plan, product truth table, and architecture-drift checklist so later
parallel branches can work without colliding or breaking product architecture.

## Goals

- Make queue breaches visible in Analytics and Alerts.
- Show both alert taxonomy and alert provenance.
- Add one-time LPR visit decisions without changing global vehicle policy.
- Keep Settings focused on defaults, purpose catalog, taxonomy, and optional
  admin registry.
- Define replay-safe Operations Ledger event contracts without extracting a
  service.
- Prove after-hours governance and false-escalation reduction through tests.
- Keep Forensics honest as an external AI job submission and callback viewer.
- Add UAT chains that prove business workflows, not only page loads.

## Non-Goals

- No public route rename.
- No API Gateway traffic switch.
- No service extraction.
- No production deployment or config mutation.
- No live data mutation.
- No DB migration or new index unless the coordinator approves an ADR.
- No fake AI processor implementation.

## Architecture

The architecture remains additive. Existing services keep ownership:

- Topology owns AI-rule criteria, calibration, and measurement validation.
- Analytics owns current AI-rule measurement projection and ledger derivation.
- Alerts owns alert storage, taxonomy, notification, and alert listing.
- LPR/Analytics current LPR surfaces continue serving visit and policy data.
- Operations Ledger keeps current routes and owner-service compatibility.
- Forensics continues to submit jobs to the external processor and accept
  callbacks.

Versioned event contracts are introduced as shared types and tests first. They
document how business events become ledger exceptions, but they do not introduce
JetStream, CQRS, or service extraction in this phase.

## Components

### Product Readiness Docs

Files:

- `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- `docs/product-readiness/product-truth-table.md`
- `docs/product-readiness/no-architecture-drift-checklist.md`

Purpose:

- Freeze scope and guardrails.
- Label what exists, partly exists, is missing, is deferred, or is out of
  scope.
- Assign file ownership and acceptance criteria for future branches.

### Queue And Alerts Provenance

Primary change area:

- `apps/web/app/[locale]/alerts/page.tsx`
- `apps/web/lib/ai-rule-alert-summary.ts`
- `apps/web/lib/alerts-export.ts`
- `apps/web/app/[locale]/analytics/page.tsx`
- `services/analytics/src/services/analytics.service.ts`
- `services/alerts/src/app.service.ts`
- `services/reports/src/services/reports.service.ts`

Design:

- Reuse existing `payload.aiRule` as the initial provenance source.
- Treat `intent` as code source truth and `ruleIntent` as a display/export
  label when needed.
- Add structured provenance UI and export columns before considering backend
  nested search/indexes.

### LPR Visit Decisions

Primary change area:

- `libs/shared/src/types.ts`
- `services/api-gateway/src/dto/lpr.dto.ts`
- `services/api-gateway/src/api/lpr/lpr.controller.ts`
- `services/analytics/src/models/lpr-visit-session.model.ts`
- `services/analytics/src/services/analytics-queries.service.ts`
- `apps/web/app/[locale]/lnpr/page.tsx`
- `apps/web/lib/lnpr.ts`

Design:

- Add visit decisions as one-time session history.
- Keep global plate policy writes separate.
- Allow optional policy update only through explicit privileged action.
- Stop for ADR if a durable migration is needed.

### Operations Ledger Event Contracts

Primary change area:

- `libs/shared/src/domain/operations-ledger.ts`
- `services/analytics/src/services/operations-ledger.service.ts`
- `services/analytics/src/services/operations-ledger-rule-engine.ts`
- `services/operations-ledger/src/contracts/*`
- `services/operations-ledger/src/outbox/*`

Design:

- Define envelope schemas and contract tests.
- Add idempotency/dead-letter tests around existing derivation paths.
- Avoid eventing infrastructure changes.

### Forensics UI Contract

Primary change area:

- `apps/web/components/forensics/forensics-workspace.tsx`
- `services/api-gateway/src/api/forensics/*`
- `services/forensics/src/*`

Design:

- Preserve backend truth: disabled processor returns `503` and no fake job.
- Add a first-class processor-disabled UI state.
- Keep results tied to callback evidence.

## Data Flow

Queue flow:

1. AI service sends queue measurement.
2. Topology validates criteria, calibration, rule, geometry, and schedule.
3. Analytics stores measurement and creates alert when threshold is breached.
4. Alerts UI shows taxonomy plus provenance.
5. Analytics shows queue breach count.
6. Ledger receives event envelope or compatible derivation and creates one
   exception.
7. Human resolves or marks false/authorized.

LPR flow:

1. LPR recognition creates visit session.
2. Hub evaluates plate policy.
3. Operator records one-time decision.
4. Global policy remains unchanged unless explicitly updated.
5. Ledger records decision with actor and evidence.

Forensics flow:

1. User submits source and search parameters.
2. Hub validates tenant and camera scope.
3. Hub submits job to external AI processor when enabled.
4. Processor sends callback.
5. UI shows queued/running/done/error or processor disabled.

## Error Handling

- Missing tenant or source scope fails closed.
- Missing or malformed event envelope goes to dead-letter with redaction.
- Duplicate event uses idempotency key and does not create duplicate exception.
- Disabled forensics processor displays an explicit disabled state.
- Weak evidence marks the event as needing review, not as cleanly resolved.

## Testing Strategy

- Unit tests for helpers, DTOs, and contract types.
- Service tests for idempotency, dead-lettering, and permission checks.
- Web tests for provenance blocks, queue cards, LPR decision UI, and Forensics
  disabled state.
- E2E/UAT tests for business chains after feature slices land.
- `git diff --check` on every branch.

## Approval State

User approved Option 1: write orchestrator docs first.

Implementation coding remains gated behind the implementation plan and future
execution choice.
