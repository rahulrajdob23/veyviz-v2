# AI Rules Scene Calibration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the first production slice that turns generic drawing ROIs into typed AI scene-calibration rules for Entry Line, Exit Line, Passage Line, Count Zone, and Ignore Region.

**Architecture:** Reuse the existing `CameraCalibrationDraftInput`, publish/version lifecycle, topology sync, and readiness callback path. Add minimal rule metadata to existing line, polygon, and ignore-region entries so AI services receive core semantics without a parallel rule store. Keep thresholds, schedules, alert severity, queue/dwell/baggage/LPR rules, and advanced alert behavior out of V1.

**Tech Stack:** TypeScript, Zod shared schemas, Next.js App Router, React, existing UI components, package tests via `pnpm --filter @veyviz/web test`, shared build via `pnpm --filter @veyviz/shared run build`.

---

### Task 1: Shared Rule Metadata Contract

**Files:**

- Modify: `libs/shared/src/domain/camera-calibration.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-mapper.spec.ts`

- [ ] **Step 1: Write the failing schema test**

Add a mapper spec case that parses a calibration draft with `rule` metadata on an entry line, count zone, and ignore region:

```ts
expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
expect(draft.entranceLines[0].rule).toMatchObject({
  ruleId: 'rule_main_entry',
  intent: 'entry_line',
  objectClass: 'person',
  countBehavior: 'count_in',
});
expect(draft.perimeterPolygons[0].rule).toMatchObject({
  ruleId: 'rule_lobby_count',
  intent: 'count_zone',
  objectClass: 'person',
  countBehavior: 'count_latest',
});
expect(draft.ignoreRegions[0].rule).toMatchObject({
  ruleId: 'rule_ignore_reflection',
  intent: 'ignore_region',
});
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts
```

Expected: fails because strict shared calibration schemas reject `rule`.

- [ ] **Step 3: Implement minimal schema types**

Add:

```ts
export const CameraCalibrationRuleIntentSchema = z.enum([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'ignore_region',
]);

export const CameraCalibrationRuleMetadataSchema = z.discriminatedUnion('intent', [
  CameraCalibrationLineRuleMetadataSchema,
  CameraCalibrationCountZoneRuleMetadataSchema,
  CameraCalibrationIgnoreRegionRuleMetadataSchema,
]);
```

Add optional intent-specific `rule` to entrance line, perimeter polygon, and ignore region schemas. Export inferred metadata, object-class, and count-behavior types.

- [ ] **Step 4: Re-run schema/mapper tests and shared build**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts
pnpm --filter @veyviz/shared run build
```

### Task 2: Mapper Intent Round Trip

**Files:**

- Modify: `apps/web/lib/calibration/camera-calibration-mapper.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-mapper.spec.ts`

- [ ] **Step 1: Write failing mapper tests**

Add tests proving:

- `entry_line`, `exit_line`, and `passage_line` map into `entranceLines` with matching `lineType`, `enterFrom`, and rule metadata.
- `count_zone` maps into `perimeterPolygons` with `areaType: "generic_zone"` and rule metadata.
- `ignore_region` maps into `ignoreRegions`, not `perimeterPolygons`.
- `cameraCalibrationToRois` round-trips all three calibration arrays back into ROI intent metadata.

- [ ] **Step 2: Run mapper tests and verify RED**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts
```

Expected: tests fail because `CalibrationRoi` has no rule intent metadata and ignores `ignoreRegions`.

- [ ] **Step 3: Implement mapper support**

Extend `CalibrationRoi` with:

```ts
intent?: CameraCalibrationRuleIntent;
objectClass?: CameraCalibrationRuleObjectClass;
countBehavior?: CameraCalibrationRuleCountBehavior;
```

Behavior:

- `entry_line` -> `lineType: "entrance"`, `countBehavior: "count_in"`.
- `exit_line` -> `lineType: "exit"`, `countBehavior: "count_out"`.
- `passage_line` -> `lineType: "passage"`, `countBehavior: "count_net"`.
- `count_zone` -> `areaType: "generic_zone"`, `countBehavior: "count_latest"`.
- `ignore_region` -> `ignoreRegions` with no object-class or count behavior in published calibration metadata.

- [ ] **Step 4: Preserve round-trip display data**

Update `cameraCalibrationToRois` to include rule metadata from `entranceLines`, `perimeterPolygons`, and `ignoreRegions`. Use distinct fallback colors per intent.

- [ ] **Step 5: Run mapper tests**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts
```

Expected: mapper tests pass.

### Task 3: UI Intent Toolbox And Inspector

**Files:**

- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Modify: `apps/web/app/[locale]/admin/tools/drawing/page.tsx`
- Modify: `apps/web/i18n/messages/en.json`
- Modify: `apps/web/i18n/messages/ar.json`

- [ ] **Step 1: Rename page copy**

Change page title to "AI Rules & Scene Calibration". Change description to "Define scene rule primitives for AI calibration, publish versions, and track readiness." Change first tab label to "Scene Rules".

- [ ] **Step 2: Add V1 intent controls**

Add an intent selector with:

- Entry Line
- Exit Line
- Passage Line
- Count Zone
- Ignore Region

Intent selection sets the default geometry: line for entry/exit/passage; polygon for count/ignore.

- [ ] **Step 3: Add compact inspector fields**

Expose:

- Name
- Intent
- Object class
- Direction for line intents
- Count behavior as read-only derived text

When fields change, update the selected ROI and mark calibration dirty.

- [ ] **Step 4: Add validation summary**

Before save/publish, derive validation errors from current ROIs. Disable Publish when blocking errors exist. Show the first few errors near the status strip. Save Draft may remain available when warnings are absent or only non-blocking.

- [ ] **Step 5: Preserve legacy polygon save metadata**

When writing to `/web-api/polygons` and PWA snapshots, include `intent`, `objectClass`, and `countBehavior` so offline state does not drop rule metadata.

### Task 4: ASVS L2 And Contract Documentation

**Files:**

- Modify: `docs/camera-calibration-api-contract.md`
- Modify: `docs/ai-service-redis-contract.md`
- Modify: `docs/camera-calibration-operator-runbook.md`

- [ ] **Step 1: Document V1 rule metadata**

Document minimal `rule` metadata on `entranceLines`, `perimeterPolygons`, and `ignoreRegions`.

- [ ] **Step 2: Document security controls**

Call out ASVS L2-relevant controls:

- Logged-in operator routes use existing authorization.
- Draft/publish/readiness schemas are strict and reject unknown URL/credential fields.
- Tenant ID is taken from authenticated session/service-client principal, not trusted request body.
- Topology sync omits raw stream URLs, signed URLs, frame bytes, and internal DB fields.
- Readiness callbacks must be service-client authenticated, idempotent, and scoped to the published `calibrationVersion`.
- Stale or mismatched calibration events must be rejected or marked stale.
- Publish/readiness transitions must be audit-visible.

- [ ] **Step 3: Document V1 limitations**

State that readiness is shown but not yet required for publish, advanced rule criteria are deferred, and legacy uncorrelated events continue during rollout.

### Task 5: Verification, ChatGPT Challenge, And Deploy Gate

**Files:**

- No direct production file ownership; this task validates the completed slice.

- [ ] **Step 1: Run focused tests**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts lib/calibration/camera-calibration-readiness.spec.ts
pnpm --filter @veyviz/shared run build
pnpm run check:i18n
git diff --check
```

- [ ] **Step 2: Run browser UI verification**

Start the app if needed. Open the drawing page in the browser, verify title/copy, intent selector, inspector fields, validation, save draft and publish controls render without overlap.

- [ ] **Step 3: Send implementation summary to ChatGPT agent**

Ask ChatGPT to challenge the actual diff and test evidence. Wait for its response before deployment.

- [ ] **Step 4: Deploy only after agreement**

Use the repo deploy-test skill and canonical deployment path only after local tests, browser checks, Codex review, ASVS L2 review, and ChatGPT review agree the slice is safe.
