# Veyviz Mobile v2 — Watchlist Alert Contract (backend)

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` or
> `superpowers:executing-plans`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let the mobile app tell a watchlist match apart from any other alert, and name the person
who was seen — by adding two fields to the mobile alert projection.

**Scope exception.** Every v2 plan declares `services/` off-limits. **This plan is the authorised
exception**, granted by the product owner on 2026-07-27 after the alternative was cutting the
Watchlist Activity screen entirely. It touches `services/mobile-experience/` only. All other
services, `apps/web`, `libs/` and `deploy/` remain off-limits.

**Runs before:** the Insights plan's watchlist tasks, which are blocked until this lands.

## Why this is needed

`projectedAlertSchema` (`services/mobile-experience/src/contracts.ts:307-323`) is `.strict()` and
emits thirteen fields. `projectAlert` (`projection.ts:86-107`) folds the machine-readable type into
the human `title` and drops the watchlist metadata:

```ts
title: stringField(row, 'title', 'name', 'type', 'typeKey'),   // type collapsed into prose
// watchlistPersonId - dropped
// payload            - dropped
```

Because the schema is strict, a field absent from it **cannot** reach the device. So on the phone
there is no way to identify an alert as a watchlist match, and no person to name. The Watchlist
Activity screen would ship permanently empty.

The data exists upstream. `services/alerts/src/domains/alerts/alerts.service.ts:289-312` stores
`type` at the top level and both `watchlistPersonId` and `watchlistPersonName` inside `payload`.
Only the mobile projection discards them.

## What crosses the boundary — and what deliberately does not

| Field                                | Crosses? | Reason                                                                                                  |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------- |
| `typeKey`                            | **yes**  | Machine-readable type. Without it no alert can be classified, and this is useful well beyond watchlist. |
| `watchlistPersonName`                | **yes**  | The screen's entire purpose is telling the owner _who_ was seen.                                        |
| `watchlistPersonId`                  | **no**   | An internal identifier the UI must never render. The name is what the user needs.                       |
| `similarity` / `similarityThreshold` | **no**   | See below.                                                                                              |
| Face imagery or embeddings           | **no**   | Never. Spec §2.4 already refuses the person registry on exactly these grounds.                          |

**On the match score.** The original design showed `91% match · needs 80%`. It is deliberately not
added, for three reasons:

1. It is a biometric confidence value attached to a named individual — the most sensitive data class
   in this product. Adding it to a phone payload deserves its own privacy decision, not a side effect
   of unblocking a screen.
2. The design review judged it wrong for the audience anyway: a non-technical owner is being asked to
   reason about face-recognition thresholds. "Someone you're watching for was seen" is the useful
   sentence.
3. I could not confirm from source that `similarity` is reliably present on the stored alert row.
   Adding a field I cannot cite would repeat the exact mistake this whole revision exists to correct.

If the product owner later wants confidence surfaced, the right shape is a coarse band —
`'strong' | 'possible'` — computed server-side against the person's configured threshold, so the raw
biometric number never leaves the backend. That is a follow-on decision, not this task.

**Tenant isolation and permissions are unchanged.** This adds fields to an existing projection that
already runs inside the tenant-scoped, permission-checked path. It grants no new access: a principal
who cannot read alerts still cannot read these. The `watchlist.matches.read` permission continues to
gate the Watchlist Activity screen on the client.

---

## Task 1: Extend the projected alert contract

**Files:**

- Modify: `services/mobile-experience/src/contracts.ts`
- Modify: `services/mobile-experience/src/projection.ts`
- Modify: `services/mobile-experience/src/contracts.spec.ts`

- [ ] **Step 1: Write the failing test**

  Follow the conventions already in `contracts.spec.ts` (Jest, `describe`/`it`). Add:

```ts
describe('projectedAlertSchema - watchlist fields', () => {
  it('carries the machine-readable type so an alert can be classified', () => {
    const projected = projectAlert({
      id: 'alert-1',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      payload: { watchlistPersonName: 'Ravi Menon' },
    });
    expect(projected.typeKey).toBe('watchlist_match');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('leaves both fields undefined on an ordinary alert', () => {
    const projected = projectAlert({
      id: 'alert-2',
      type: 'perimeter_breach',
      severity: 'critical',
      status: 'open',
    });
    expect(projected.typeKey).toBe('perimeter_breach');
    expect(projected.watchlistPersonName).toBeUndefined();
  });

  it('never emits the person identifier or a biometric score', () => {
    const projected = projectAlert({
      id: 'alert-3',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      watchlistPersonId: 'person-9',
      payload: {
        watchlistPersonId: 'person-9',
        watchlistPersonName: 'Ravi Menon',
        similarity: 0.91,
        similarityThreshold: 0.8,
      },
    });
    // The schema is strict, so these cannot appear - this test pins the intent
    // against a future widening.
    expect(projected).not.toHaveProperty('watchlistPersonId');
    expect(projected).not.toHaveProperty('similarity');
    expect(projected).not.toHaveProperty('similarityThreshold');
    expect(projected).not.toHaveProperty('payload');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('does not fabricate a name from an unrelated payload shape', () => {
    const projected = projectAlert({
      id: 'alert-4',
      type: 'motion',
      severity: 'low',
      status: 'open',
      payload: { operator: 'someone else' },
    });
    expect(projected.watchlistPersonName).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

  Run: `pnpm --filter @veyviz/mobile-experience run test -- contracts.spec`
  Expected: FAIL — `typeKey` and `watchlistPersonName` are not in the schema, and `.strict()` means
  `projectAlert` throws if the parse input carries them.

- [ ] **Step 3: Add the two fields to the schema**

  In `contracts.ts`, inside `projectedAlertSchema`, beside `title`:

```ts
    title: optionalBoundedString,
    // Machine-readable type. `title` is prose for display and collapses type into it,
    // so a client cannot classify an alert without this.
    typeKey: optionalBoundedString,
    // Display name of the matched person on a watchlist alert. Deliberately no
    // person identifier and no biometric confidence score - see the plan header.
    watchlistPersonName: optionalBoundedString,
```

Keep `.strict()`. It is what guarantees nothing else leaks.

- [ ] **Step 4: Populate them in the projection**

  In `projection.ts`, inside `projectAlert`:

```ts
const payload = asRecord(row.payload);
return projectedAlertSchema.parse({
  id: stringField(row, 'id', '_id', 'alertId'),
  title: stringField(row, 'title', 'name', 'type', 'typeKey'),
  typeKey: stringField(row, 'typeKey', 'type'),
  // Read only from the explicit payload record. Falling back to the row would let
  // an unrelated top-level field be rendered as a person's name.
  watchlistPersonName: payload
    ? stringField(payload, 'watchlistPersonName', 'personName')
    : undefined,
  // ...existing fields unchanged
});
```

`asRecord` and `stringField` already exist in this module.

- [ ] **Step 5: Run the tests**

  Run: `pnpm --filter @veyviz/mobile-experience run test`
  Expected: PASS, including every pre-existing spec. `mobile-experience.service.spec.ts` is large and
  asserts projected shapes in several places — if any snapshot or deep-equal now fails because two
  optional fields appeared, update it deliberately and note which assertion changed. Do not loosen a
  strict-shape assertion to make it pass.

- [ ] **Step 6: Commit**

```bash
git add services/mobile-experience/src/
git commit -m "feat(mobile-experience): expose alert type and watchlist person name"
```

---

## Task 2: Verify it reaches the device

- [ ] **Step 1: Confirm nothing else in the path strips it**

  The gateway proxies rather than re-projecting — `services/api-gateway/src/api/mobile/mobile-read.service.ts`
  contains no `project*` call. Re-confirm with:

```bash
grep -rn "projectAlert\|projectedAlertSchema" services/api-gateway/src
```

Expected: no matches. If there are, that layer needs the same two fields.

- [ ] **Step 2: Confirm against a real tenant**

  Call `GET /api/mobile/v1/alerts` for a tenant that has watchlist matches and confirm the response
  carries `typeKey`, and `watchlistPersonName` on the watchlist rows. Record one redacted example in
  the ground-truth document's alert section.

  If `typeKey` arrives but `watchlistPersonName` is absent on a genuine watchlist alert, the gap is
  upstream in `services/alerts` rather than here — stop and report rather than widening this task.

- [ ] **Step 3: Update the ground truth**

  In `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`:
  - Add `typeKey` and `watchlistPersonName` to the alert field table.
  - Replace §6 (the Watchlist Activity blocker) with a note that the contract was extended by this
    plan, listing exactly what does and does not cross — so nobody later assumes the score is
    available.

- [ ] **Step 4: Unblock the Insights plan**

  In `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-insights.md`:
  - Watchlist detection uses `typeKey === 'watchlist_match'`. Delete the hedging across
    `category`/`type`/`alertTypeKey` — only `typeKey` arrives.
  - The person's name is `watchlistPersonName`, directly on the alert.
  - **Delete the match-score line entirely** (`91% match · needs 80%`) and its tests. The score does
    not cross the boundary, and the design review judged it wrong for the audience regardless. Card
    copy becomes person, risk from `severity`, camera, location, time.
  - Remove the "flagged for privacy review" note about the score, since the score is gone. Keep a
    shorter note that a named person on a match feed still warrants a privacy sign-off before release.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/
git commit -m "docs(mobile): unblock watchlist activity against the extended contract"
```

---

## Definition of done

- `projectedAlertSchema` carries `typeKey` and `watchlistPersonName`, and remains `.strict()`.
- No person identifier, similarity score, threshold or payload passthrough is added.
- `pnpm --filter @veyviz/mobile-experience run test` passes with no loosened assertions.
- A real tenant response is confirmed to carry both fields.
- The ground truth and the Insights plan are updated, and the Watchlist blocker in §6 is retired.
- No file outside `services/mobile-experience/src/` and `docs/` is modified.
