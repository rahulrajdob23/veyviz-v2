# Drawing UI Operational Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the AI Rules / Camera Calibration page visually match the intended product direction and make the Integration Flow / Downstream Impact cards behave like honest operational status controls.

**Architecture:** This is a web-only UI polish change. It preserves the existing calibration/readiness/criteria APIs and derives richer visible states from the already-loaded draft, published calibration, readiness, topology cursor, selected rule, and dirty-state values. The page must remain a PWA-friendly responsive tool surface across desktop, tablet, and narrow mobile viewports without clipped controls, hidden operational cards, awkward horizontal scroll, or controls that disappear unpredictably during vertical scrolling.

**Tech Stack:** Next.js app router, React client components, shadcn/Radix tabs, Tailwind, Playwright E2E, existing drawing i18n messages.

---

### Task 1: Polish Drawing Page Tabs

**Files:**

- Modify: `apps/web/app/[locale]/admin/tools/drawing/page.tsx`
- Test: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Replace the generic centered tab treatment**

Use the existing `TabsList` / `TabsTrigger` components with local class overrides:

```tsx
<TabsList
  data-testid="drawing-tool-tabs"
  className="h-11 w-full justify-start rounded-lg border border-slate-800/70 bg-slate-900/80 px-4 py-0"
>
  <TabsTrigger
    data-testid="drawing-tool-tab-drawing"
    value="drawing"
    className="h-11 min-w-0 rounded-none border-b-2 border-transparent bg-transparent px-1 text-sm shadow-none data-[state=active]:border-blue-500 data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none"
  >
    {t('tabs.drawing')}
  </TabsTrigger>
  <TabsTrigger
    data-testid="drawing-tool-tab-features"
    value="features"
    className="ml-6 h-11 min-w-0 rounded-none border-b-2 border-transparent bg-transparent px-1 text-sm shadow-none data-[state=active]:border-blue-500 data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none"
  >
    {t('tabs.features')}
  </TabsTrigger>
</TabsList>
```

- [ ] **Step 2: Add E2E assertions**

Assert that the drawing tab container exists and that the active tab uses the underline class:

```ts
await expect(page.getByTestId('drawing-tool-tabs')).toBeVisible();
await expect(page.getByTestId('drawing-tool-tab-drawing')).toHaveAttribute('data-state', 'active');
await expect(page.getByTestId('drawing-tool-tab-drawing')).toHaveClass(
  /data-\[state=active\]:border-blue-500/,
);
```

### Task 2: Fix Schedule Control Overflow

**Files:**

- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Test: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Stack timed controls inside the criteria panel**

Keep the label column, but make the mode selector span the nested control grid and give each time input its own half-width slot:

```tsx
<div className="grid grid-cols-2 gap-2">
  <Select ...>
    <SelectTrigger className="col-span-2 h-8 bg-slate-950/60">
      <SelectValue />
    </SelectTrigger>
    ...
  </Select>
  <Input aria-label={UI_TEXT.scheduleStartTime} className="h-8 min-w-0 bg-slate-950/60" type="time" ... />
  <Input aria-label={UI_TEXT.scheduleEndTime} className="h-8 min-w-0 bg-slate-950/60" type="time" ... />
</div>
```

- [ ] **Step 2: Add accessible labels**

Add `scheduleStartTime` and `scheduleEndTime` to `DEFAULT_UI_TEXT` and Arabic drawing messages.

- [ ] **Step 3: Add E2E assertions**

After selecting Restricted Zone, assert both time controls are present and disabled while the schedule is `Always`.

```ts
await expect(page.getByLabel('Schedule start time')).toBeDisabled();
await expect(page.getByLabel('Schedule end time')).toBeDisabled();
```

### Task 3: Make Integration Flow Stateful

**Files:**

- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Test: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Derive per-step status**

Build an `integrationFlowSteps` array from published calibration, topology cursor, readiness status, and AI acknowledgement:

```ts
const integrationFlowSteps = [
  {
    key: 'publish',
    label: UI_TEXT.integrationStepPublish,
    status: calibrationVersion ? UI_TEXT.published : UI_TEXT.pending,
    detail: calibrationVersion ? `v${calibrationVersion}` : UI_TEXT.draftOnly,
  },
  {
    key: 'read',
    label: UI_TEXT.integrationStepRead,
    status: topologyCursor ? UI_TEXT.tracked : UI_TEXT.waiting,
    detail: topologyCursor ?? UI_TEXT.notReported,
  },
  {
    key: 'validate',
    label: UI_TEXT.integrationStepValidate,
    status: activeReadiness ? aiServiceAcknowledgement : UI_TEXT.notReported,
    detail: activeReadiness?.status ?? UI_TEXT.notReported,
  },
  {
    key: 'callback',
    label: UI_TEXT.integrationStepCallback,
    status: activeReadiness ? aiServiceAcknowledgement : UI_TEXT.waiting,
    detail: activeReadiness?.serviceClientId ?? UI_TEXT.notReported,
  },
  {
    key: 'emit',
    label: UI_TEXT.integrationStepEmit,
    status: activeReadiness?.status === 'ready' ? UI_TEXT.ready : UI_TEXT.awaitingAi,
    detail: activeReadiness?.reportedAt
      ? formatCalibrationTimestamp(activeReadiness.reportedAt)
      : UI_TEXT.notRunYet,
  },
];
```

- [ ] **Step 2: Render each step as a selectable status button**

Each step gets `data-testid="integration-step-${key}"`, a badge, a detail line, and selected-state border styling.

- [ ] **Step 3: Add an E2E assertion**

Assert the publish and callback step buttons exist and show pending/waiting when no published calibration exists.

### Task 4: Make Downstream Impact Stateful

**Files:**

- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Test: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Build downstream impact items with keys and details**

Use the existing labels, icons, and statuses. Add a selected key state and detail strip that shows selected label, status, and the existing downstream summary.

- [ ] **Step 2: Render impact cards as buttons**

Each downstream card gets `data-testid="downstream-impact-${key}"` and selected-state styling. Do not add operator-editable callback or webhook controls.

- [ ] **Step 3: Add an E2E assertion**

Click Analytics and verify the selected detail strip says `Analytics`, its status, and the current published-calibration summary.

### Task 5: Verify And Deploy

**Files:**

- Modify: `context/CURRENT_TASK.md` after verification/deployment.

- [ ] **Step 1: Run focused formatting and checks**

```powershell
pnpm exec prettier --write apps/web/app/[locale]/admin/tools/drawing/page.tsx apps/web/components/drawing/VideoCanvasOverlay.tsx apps/web/tests/e2e/drawing-ai-rules.spec.ts apps/web/i18n/messages/drawing.ts
pnpm run check:i18n
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
pnpm --filter @veyviz/web run build
git diff --check
```

- [ ] **Step 2: Browser proof**

Open the drawing page locally or against the deployed URL after rollout, capture a screenshot, and verify:

- underline active tab treatment
- schedule time controls do not overflow
- Integration Flow step cards expose individual statuses
- Downstream Impact cards are selectable
- desktop, tablet, and mobile viewport screenshots show no clipped tab, time field, status card, or bottom operational card
- vertical scrolling keeps the page usable: toolbars wrap, details remain reachable, and the canvas/status/bottom sections do not overlap

- [ ] **Step 3: ChatGPT agent review**

Send a concise review brief and screenshot to the ChatGPT agent after action-time confirmation, then incorporate any actionable feedback.

- [ ] **Step 4: Web-only deployment**

Build and deploy only the web image, preserve live Helm values, wait for rollout, then run runtime/auth/signed-out smoke and the focused drawing proof.
