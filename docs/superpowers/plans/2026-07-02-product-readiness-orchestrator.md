# Product Readiness Orchestrator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create the planning and coordination layer for Drawing/AI Rules, Analytics, Alerts provenance, LPR, Operations Ledger, Forensics, and UAT product readiness.

**Architecture:** This plan is documentation-first and architecture-preserving. It freezes current truths, file ownership, guardrails, acceptance criteria, and merge order before any feature code branch starts.

**Tech Stack:** Markdown docs, existing pnpm monorepo, Next.js web app, NestJS services, shared TypeScript contracts, Playwright E2E, Node test runner.

---

### Task 1: Product Readiness Orchestrator Docs

**Files:**

- Create: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Create: `docs/product-readiness/product-truth-table.md`
- Create: `docs/product-readiness/no-architecture-drift-checklist.md`
- Create: `docs/superpowers/specs/2026-07-02-product-readiness-orchestrator-design.md`
- Create: `docs/superpowers/plans/2026-07-02-product-readiness-orchestrator.md`

- [ ] **Step 1: Verify clean isolated worktree**

Run:

```powershell
git status --short
git branch --show-current
```

Expected:

```text
codex/product-readiness-orchestrator
```

`git status --short` should be empty before edits.

- [ ] **Step 2: Create documentation directories**

Run:

```powershell
New-Item -ItemType Directory -Force -Path docs\product-readiness,docs\superpowers\specs,docs\superpowers\plans
```

Expected: command exits `0`.

- [ ] **Step 3: Write readiness plan**

Create `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
with these exact sections:

```markdown
# Drawing, Analytics, LPR, Ledger Product Readiness Plan

## Goal

## Non-Negotiable Guardrails

## Current Read-Only Findings

## Workstreams

## Merge Order

## Stop Conditions
```

Required content:

- product truth statement;
- no route breaks;
- no service extraction;
- no production mutation;
- no unapproved DB migrations;
- one section each for queue/alerts, LPR, ledger, forensics;
- eight workstreams with branch names and tests;
- merge order from orchestrator docs through final readiness summary.

- [ ] **Step 4: Write product truth table**

Create `docs/product-readiness/product-truth-table.md`.

Required columns:

```markdown
| Claim | Status | Evidence | Product Decision |
```

Required status values:

```text
Exists today
Partly exists
Missing
Deferred
Out of scope
```

Required claims:

- `Queue breaches today` is missing from Analytics.
- Alerts already carry some AI-rule provenance.
- Alert taxonomy is separate from provenance.
- LPR one-time visit decisions are missing.
- LPR global vehicle policy exists.
- Manager authorization must not globally allow a plate.
- Ledger event contracts are partly present but not first-class.
- Forensics processor disabled state is backend-truthful.

- [ ] **Step 5: Write no-architecture-drift checklist**

Create `docs/product-readiness/no-architecture-drift-checklist.md`.

Required sections:

```markdown
## Route Stability

## Service Boundary

## Data And Schema

## Tenant And Permissions

## Product Semantics

## Runtime Safety

## Required Test Classes

## Merge Gate
```

Required merge blockers:

- public route rename;
- production config mutation;
- live data mutation;
- unapproved DB migration/index;
- silent global vehicle-policy mutation from one-time visit decision;
- duplicate ledger exceptions from replayed events;
- Forensics UI claiming processor work while disabled.

- [ ] **Step 6: Write Superpowers design spec**

Create `docs/superpowers/specs/2026-07-02-product-readiness-orchestrator-design.md`.

Required sections:

```markdown
# Product Readiness Orchestrator Design

## Summary

## Goals

## Non-Goals

## Architecture

## Components

## Data Flow

## Error Handling

## Testing Strategy

## Approval State
```

Required design decisions:

- additive contracts first;
- no service extraction;
- `payload.aiRule` reused before adding search indexes;
- LPR visit decisions are separate from plate policy;
- Forensics remains external processor job submission/results viewer.

- [ ] **Step 7: Write this implementation plan**

Create `docs/superpowers/plans/2026-07-02-product-readiness-orchestrator.md`.

Required header:

```markdown
# Product Readiness Orchestrator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create the planning and coordination layer for Drawing/AI Rules, Analytics, Alerts provenance, LPR, Operations Ledger, Forensics, and UAT product readiness.

**Architecture:** This plan is documentation-first and architecture-preserving. It freezes current truths, file ownership, guardrails, acceptance criteria, and merge order before any feature code branch starts.

**Tech Stack:** Markdown docs, existing pnpm monorepo, Next.js web app, NestJS services, shared TypeScript contracts, Playwright E2E, Node test runner.
```

- [ ] **Step 8: Self-review docs for unresolved markers**

Run:

```powershell
$patterns = @('T' + 'BD', 'TO' + 'DO', 'fill ' + 'in', 'implement ' + 'later', 'coming ' + 'soon', 'REPLACE' + '_ME')
Get-ChildItem docs\product-readiness,docs\superpowers\specs\2026-07-02-product-readiness-orchestrator-design.md,docs\superpowers\plans\2026-07-02-product-readiness-orchestrator.md -File -Recurse |
  Select-String -Pattern $patterns
```

Expected: no matches.

- [ ] **Step 9: Validate markdown diff**

Run:

```powershell
git diff --check
```

Expected: no output and exit code `0`.

- [ ] **Step 10: Inspect changed files**

Run:

```powershell
git diff -- docs\product-readiness docs\superpowers\specs\2026-07-02-product-readiness-orchestrator-design.md docs\superpowers\plans\2026-07-02-product-readiness-orchestrator.md
```

Expected:

- five new docs;
- no app code changes;
- no production config changes.

- [ ] **Step 11: Commit docs**

Run:

```powershell
git add docs\product-readiness docs\superpowers\specs\2026-07-02-product-readiness-orchestrator-design.md docs\superpowers\plans\2026-07-02-product-readiness-orchestrator.md
git commit -m "docs(product): add readiness orchestrator plan"
```

Expected: commit succeeds.

### Task 2: Operations Ledger Event Contract Plan Handoff

**Files:**

- Read: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Read: `docs/product-readiness/no-architecture-drift-checklist.md`
- Future modify: `libs/shared/src/domain/operations-ledger.ts`
- Future modify: `services/analytics/src/services/operations-ledger.service.ts`
- Future modify: `services/operations-ledger/src/contracts/operations-ledger-command-contracts.ts`

- [ ] **Step 1: Start branch**

Run:

```powershell
git worktree add E:\Quadbridge\Veyviz\codex-worktrees\operations-ledger-event-contract -b codex/operations-ledger-event-contract
```

Expected: isolated worktree on `codex/operations-ledger-event-contract`.

- [ ] **Step 2: Write failing schema tests**

Add tests that require these event names:

```text
analytics.queue_threshold_breached.v1
analytics.restricted_zone_presence.v1
lpr.plate_recognized.v1
lpr.policy_matched.v1
operations.ledger.decision_recorded.v1
drawing.calibration_published.v1
drawing.calibration_readiness_changed.v1
```

Expected first run: fail because schemas are not first-class yet.

- [ ] **Step 3: Add additive shared event envelope types**

Add optional shared fields:

```ts
eventId;
eventType;
tenantId;
sourceService;
occurredAt;
receivedAt;
schemaVersion;
dedupeKey;
sourceEventId;
payloadHash;
correlation;
measurement;
evidence;
```

Expected: no existing route or payload shape breaks.

- [ ] **Step 4: Add idempotency and dead-letter tests**

Test duplicate source events create one ledger exception.

Test missing tenant/camera/rule/calibration produces a rejected/dead-letter
record with redacted payload.

- [ ] **Step 5: Run focused tests**

Run:

```powershell
pnpm --filter @veyviz/analytics test
pnpm --filter @veyviz/operations-ledger test
git diff --check
```

Expected: green focused test set.

### Task 3: LPR Visit Decisions Plan Handoff

**Files:**

- Read: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Future modify: `libs/shared/src/types.ts`
- Future modify: `services/api-gateway/src/dto/lpr.dto.ts`
- Future modify: `services/api-gateway/src/api/lpr/lpr.controller.ts`
- Future modify: `services/analytics/src/models/lpr-visit-session.model.ts`
- Future modify: `apps/web/app/[locale]/lnpr/page.tsx`
- Future modify: `apps/web/lib/lnpr.ts`

- [ ] **Step 1: Start branch**

Run:

```powershell
git worktree add E:\Quadbridge\Veyviz\codex-worktrees\lpr-visit-decisions-policy-workflow -b codex/lpr-visit-decisions-policy-workflow
```

- [ ] **Step 2: Write failing decision validation tests**

Require enum values:

```text
denied_entry
authorized_once
authorized_by_manager
false_read
escalated
resolved
```

Require optional approval fields:

```text
approvedByName
approvedByRole
approvalNote
approvalExpiresAt
```

- [ ] **Step 3: Implement additive decision history**

Use existing visit session/operator action shape if possible.

Stop for ADR if a DB migration is required.

- [ ] **Step 4: Prove policy separation**

Add test proving one-time `authorized_once` does not call or mutate
`/api/lpr/vehicle-policies`.

- [ ] **Step 5: Run focused tests**

Run:

```powershell
pnpm --filter @veyviz/web test -- lnpr
pnpm --filter @veyviz/web exec playwright test tests/e2e/lnpr.spec.ts --project=chromium
pnpm --filter @veyviz/api-gateway test -- lpr.controller
pnpm --filter @veyviz/analytics test -- analytics-queries
git diff --check
```

### Task 4: Queue Alerts And Analytics Plan Handoff

**Files:**

- Read: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Future modify: `apps/web/app/[locale]/alerts/page.tsx`
- Future modify: `apps/web/lib/ai-rule-alert-summary.ts`
- Future modify: `apps/web/lib/alerts-export.ts`
- Future modify: `apps/web/app/[locale]/analytics/page.tsx`
- Future modify: `services/analytics/src/services/analytics.service.ts`
- Future modify: `services/reports/src/services/reports.service.ts`

- [ ] **Step 1: Start branch**

Run:

```powershell
git worktree add E:\Quadbridge\Veyviz\codex-worktrees\ai-rule-queue-alerts-analytics -b codex/ai-rule-queue-alerts-analytics
```

- [ ] **Step 2: Write failing Alerts provenance UI/export tests**

Require structured alert detail fields:

```text
ruleIntent
ruleId
geometryId
calibrationVersion
criteriaHash
measuredValue
threshold
```

Expected first run: fail until UI/export fields are added.

- [ ] **Step 3: Add Analytics queue card test**

Require default view to answer:

```text
Queue breaches today
```

Use AI-rule queue alert or measurement fixture.

- [ ] **Step 4: Implement display/export using existing payload**

Read from `payload.aiRule.intent` and display/export as `ruleIntent`.

Do not add backend indexes unless nested provenance search is approved.

- [ ] **Step 5: Run focused tests**

Run:

```powershell
pnpm --filter @veyviz/web test -- ai-rule-alert-summary
pnpm --filter @veyviz/web exec playwright test tests/e2e/alerts-tags.spec.ts --project=chromium
pnpm --filter @veyviz/analytics test -- analytics.service.spec.ts
git diff --check
```

### Task 5: Forensics UI Contract Plan Handoff

**Files:**

- Read: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Future modify: `apps/web/components/forensics/forensics-workspace.tsx`
- Future modify: `services/api-gateway/src/api/forensics/forensics.service.ts`
- Future modify: `services/forensics/src/services/processor-adapter.service.ts`

- [ ] **Step 1: Start branch**

Run:

```powershell
git worktree add E:\Quadbridge\Veyviz\codex-worktrees\forensics-ai-contract-readiness -b codex/forensics-ai-contract-readiness
```

- [ ] **Step 2: Write failing UI disabled-state test**

Mock backend `503` processor disabled response.

Require user-visible state:

```text
Processor disabled
```

Expected first run: fail if generic error copy appears.

- [ ] **Step 3: Preserve backend truth**

Do not fake queued work when `FORENSICS_PROCESSOR_ENABLED` is false.

- [ ] **Step 4: Run focused tests**

Run:

```powershell
pnpm --filter @veyviz/forensics test
pnpm --filter @veyviz/api-gateway test -- forensics
pnpm --filter @veyviz/web exec playwright test tests/e2e/forensics.spec.ts --project=chromium
git diff --check
```

### Task 6: Product UAT Plan Handoff

**Files:**

- Read: `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- Future modify: `apps/web/tests/e2e/product-readiness/*`
- Future modify: `docs/full-product-uat-regression-matrix.md`

- [ ] **Step 1: Start branch**

Run:

```powershell
git worktree add E:\Quadbridge\Veyviz\codex-worktrees\product-readiness-e2e-uat -b codex/product-readiness-e2e-uat
```

- [ ] **Step 2: Add UAT chain specs after feature slices land**

Add scenarios:

```text
Draw queue zone -> AI-rule alert -> Analytics queue count -> Ledger exception -> Resolve
LPR restricted plate -> manager authorized once -> policy unchanged -> Ledger proof
Restricted zone after hours -> no override -> exception
Restricted zone after hours -> maintenance override -> reduced escalation
Alert detail shows taxonomy plus provenance
Report/export includes decisions and provenance
```

- [ ] **Step 3: Run product-readiness E2E focused suite**

Run:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness --project=chromium
git diff --check
```

## Self-Review

- Spec coverage: all approved Option 1 deliverables are covered in Task 1.
- Unresolved-marker scan: branch names, file ownership, and future worktree
  paths are concrete.
- Type consistency: event names, LPR decision names, and provenance field names
  match the readiness docs.

## Execution Choice

Plan complete after Task 1. Future feature implementation should use:

1. Subagent-Driven execution for independent workstreams, with disjoint write
   scopes.
2. Inline execution only for a single narrow slice, such as Alerts provenance.
