# Product Readiness Review Blockers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the review blockers on `codex/product-readiness-integration` without deploying or mutating live runtime state.

**Architecture:** Keep API Gateway LPR read traffic on the existing `analytics.*` compatibility commands unless an approved ADR is added. Product-readiness additions must be additive source changes that remain provisionable through Cloud Build, Terraform, and Helm.

**Tech Stack:** NestJS services, Next.js web app, Jest, Playwright, TypeScript, Cloud Build validators, Terraform validation, Helm template validation.

---

### Task 1: Restore LPR Compatibility Boundary

**Files:**
- Modify: `services/api-gateway/src/api/analytics/analytics.service.spec.ts`
- Modify: `services/api-gateway/src/api/analytics/analytics.service.ts`
- Modify: `services/lpr/src/runtime/lpr-runtime-package-readiness.spec.ts`
- Modify: `services/lpr/src/runtime/lpr-runtime-package-readiness.ts`

- [x] Write failing API Gateway tests that require LNPR event/stat/session/policy/purpose reads to use `analytics.*` commands through the analytics client, not `lpr.*` native service commands.
- [x] Write failing readiness tests that require `runtimeTrafficSwitched=false` and `dbMigrationPerformed=false`.
- [x] Implement the minimal compatibility routing changes.
- [x] Run `node node_modules\jest\bin\jest.js --runTestsByPath services\api-gateway\src\api\analytics\analytics.service.spec.ts services\lpr\src\runtime\lpr-runtime-package-readiness.spec.ts --runInBand`.

### Task 2: Analytics Queue Breaches Today

**Files:**
- Modify: `apps/web/app/[locale]/analytics/page.tsx`
- Modify or create focused test near existing analytics tests.

- [x] Add a failing UI/unit test proving the Analytics page renders a “Queue breaches today” card from source-backed alert provenance.
- [x] Add filter controls or query construction for site, floor, zone, camera, rule intent, rule ID, geometry ID, calibration version, and date range using existing API patterns.
- [x] Implement the card and preserve existing dashboard layout.
- [x] Run focused web tests and i18n check.

### Task 3: Complete LPR Visit Decisions And Ledger Linkage

**Files:**
- Modify: `apps/web/lib/lnpr.ts`
- Modify: `apps/web/app/[locale]/lnpr/page.tsx`
- Modify: `apps/web/i18n/messages/lnpr.ts`
- Modify: `services/api-gateway/src/dto/lpr.dto.ts`
- Modify: `services/api-gateway/src/api/lpr/lpr.controller.ts`
- Modify: `services/api-gateway/src/api/analytics/analytics.service.ts`
- Modify: `services/analytics/src/domains/analytics/analytics.service.ts`
- Modify: `services/analytics/src/services/analytics-queries.service.ts`
- Modify focused web/API/analytics/E2E tests.

- [x] Write failing tests for decision values `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, and `resolved`.
- [x] Write failing tests that one-time visit decisions do not mutate global vehicle policy.
- [x] Write failing tests for permission-gated “also update plate policy” requiring `lpr.policies.write`.
- [x] Write failing tests proving ledger decision event fields include actor, time, decision, reason/evidence, plate, camera, and visit ID.
- [x] Implement the minimal enum, DTO, UI, history, policy opt-in, and ledger recording changes.

### Task 4: After-Hours Governance

**Files:**
- Modify existing AI-rule/analytics restricted-zone tests and source identified during exploration.

- [x] Write failing fixtures for restricted zone active after 8 PM.
- [x] Write failing test for 11:30 PM detection without override creating an exception.
- [x] Write failing test for 11:30 PM maintenance override suppressing/authorizing/lowering escalation.
- [x] Write failing test for weak evidence marking `evidence-needs-review`.
- [x] Implement the minimal source-backed rule handling.

### Task 5: Product Readiness Chains And Final Gate

**Files:**
- Modify existing Playwright/Jest product-readiness tests only where source-backed fixtures already exist.

- [x] Add or extend E2E/UAT proof for queue zone alert to Analytics count to Ledger exception to resolve.
- [x] Add or extend E2E/UAT proof for restricted plate denied entry to Ledger.
- [x] Add or extend E2E/UAT proof for restricted plate authorized once with policy unchanged to Ledger.
- [x] Ensure alert detail and report/export provenance checks cover the new fields.
- [ ] Rebase onto `origin/codex/full-architecture-integration`, resolve conflicts, rerun focused suites plus Cloud Build/Terraform/Helm validators, then push only `codex/product-readiness-integration`.
