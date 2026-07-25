# Mobile piece A — make the screens tell the truth — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every mobile screen either shows a true number or says something the server actually told it — no invented "session expired", no "Not available" where zero is the answer, no thumbnail that fails on every row.

**Architecture:** Three independent strands that meet at the end. (1) A diagnostic strand: three of the five defects have no root cause in source, so they are read off the running system first and fixed second. (2) A truth strand: the dashboard learns what "today" means for a site and sends a real total. (3) An honesty strand: the gateway stops discarding reason codes the owner services already send, and the app stops inventing them.

**Tech Stack:** NestJS + Zod (services), Expo/React Native + TypeScript (app), jest (`*.spec.ts` in services, `*.unit.test.ts(x)` in mobile-next), `node:test` (`*.test.mjs` in mobile-next and libs), pnpm 9.12.3 workspace.

## Global Constraints

- Node `>=20.10.0`, `pnpm@9.12.3`. If `pnpm` fails on a version or lockfile mismatch, use `npx pnpm@9.12.3` instead.
- `mobile.v1.p0` contract changes must be **strictly additive**. No existing field changes meaning or becomes required.
- Release verdict is `NOT_READY`. This plan authorises **no** production deployment, no Helm upgrade, no Terraform apply, no image push, no enabling of a mobile release flag.
- Do not bypass git hooks with `--no-verify`.
- Credentials are typed on the device with `adb shell input text` and never written to a file, a commit, a log, a URL or a query string. Do not screenshot a screen showing a password.
- Raw plate text and free-text LPR searches stay in request bodies — never in a URL, access log, client history, or route telemetry.
- `apps/mobile` is frozen (MOBILE-001). Do not edit it. `libs/mobile-runtime` stays shared between both shells.
- Copy rules, enforced by review on every user-visible string this plan touches:
  - Never name a cause the server did not state.
  - Zero is a value. Never render `0` as unavailable.
  - Distinguish "there is none" from "I could not fetch it".
- Interface text is Inter (`typography.*`); monospace is reserved for operational metadata.
- Every task ends with a commit. Run `pnpm run format:fix` before committing if prettier complains.

## File Structure

**Created**

| File                                                           | Responsibility                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `docs/mobile-v1/piece-a-observed-failures.md`                  | The captured truth: real HTTP status and body for each unexplained failure. Input to Tasks 8 and 9. |
| `services/mobile-experience/src/dayWindow.ts`                  | Pure: resolve a timezone, and turn "now" into today's `from`/`to` epoch-ms window in that timezone. |
| `services/mobile-experience/src/dayWindow.spec.ts`             | Tests for the above.                                                                                |
| `libs/shared/src/domain/timezone.ts`                           | One IANA timezone validator, shared by sites and AI rules.                                          |
| `apps/mobile-next/src/features/shared/failureMessage.ts`       | One decision about what a failed request is allowed to claim.                                       |
| `apps/mobile-next/src/features/shared/failureMessage.test.mjs` | Tests for the above.                                                                                |

**Modified**

| File                                                                 | Change                                                                                                |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `services/api-gateway/src/common/problem.filter.ts`                  | `tryMapRpcLikeException` keeps the owner's `code`.                                                    |
| `libs/shared/src/domain/site.ts`                                     | Additive optional `timezone`.                                                                         |
| `libs/shared/src/domain/ai-rule-criteria.ts`                         | `AiRuleTimezoneSchema` re-exports the shared validator.                                               |
| `libs/contracts/src/mobile-v1.ts`                                    | Additive optional `timezone` on `MobileV1ListQuerySchema`.                                            |
| `libs/mobile-runtime/src/veyvizPorts.ts`                             | The dashboard request reports the device timezone.                                                    |
| `services/mobile-experience/src/contracts.ts`                        | `projectedSiteSchema` and `mobileListQuerySchema` accept `timezone`.                                  |
| `services/mobile-experience/src/projection.ts`                       | `projectSite` carries `timezone` through.                                                             |
| `services/mobile-experience/src/mobile-experience.service.ts`        | Dashboard resolves the site timezone, counts today's alerts, and passes both totals to `p0Dashboard`. |
| `apps/mobile-next/src/features/**/*Policy.ts`, `livePresentation.ts` | Seven near-identical failure mappers become seven one-line delegations.                               |
| `apps/mobile-next/src/features/alerts/privateAlertMediaCache.ts`     | The 404 message stops diagnosing.                                                                     |

**Task dependency**

```
Task 1 (diagnose) ─────────────────────────────► Task 8, Task 9
Task 2 (gateway keeps code) ──► Task 3 (client stops guessing)
Task 4 (day window) ──► Task 5 (site tz) ──► Task 6 (device tz) ──► Task 7 (dashboard total)
All ──► Task 10 (device verification)
```

Tasks 2–7 do not depend on Task 1 and can start immediately.

---

### Task 1: Capture the real failures

**Files:**

- Create: `docs/mobile-v1/piece-a-observed-failures.md`

**Interfaces:**

- Consumes: nothing.
- Produces: a committed record of the actual HTTP status and response body for four unexplained failures. Tasks 8 and 9 read it and are undesigned until it exists.

Three of the five defects have no cause visible in source. Guessing at them produces a plausible fix that does not fix anything. This task writes down what the running system actually returns.

The APK already installed on `RZ8RB02EZ6B` is fine — do not rebuild. You are reading server behaviour, not app behaviour.

- [ ] **Step 1: Confirm the device and the installed build**

```bash
adb devices
adb shell dumpsys package ai.veyviz.mobile.next.preview | grep -E "versionName|versionCode|lastUpdateTime"
```

Expected: `RZ8RB02EZ6B` listed as `device`, package present. Record the versionName/versionCode in the deliverable.

- [ ] **Step 2: Start a clean log capture**

```bash
adb logcat -c
adb logcat -v time > "$CLAUDE_JOB_DIR/tmp/piece-a-capture.log" &
```

- [ ] **Step 3: Sign in as KGF and walk the four failing screens**

Sign in with `kgf-studio-admin@veyviz.com`. Type the password with `adb shell input text '<password>'` — never echo it into a file, and do not screenshot the login screen.

Then open, in this order, letting each screen settle for five seconds: Alerts (scroll so at least five rows render), Plates, Notifications, Recordings.

- [ ] **Step 4: Read the gateway's side of those same requests**

The client does not log HTTP status, so the authoritative record is the gateway. This is a read of production logs — it mutates nothing.

```bash
gcloud logging read \
  'resource.type="k8s_container"
   resource.labels.namespace_name="veyviz-product"
   resource.labels.container_name="api-gateway"
   httpRequest.requestUrl:"/api/mobile/v1/"
   httpRequest.status>=400' \
  --project veyviz-product --freshness=30m --limit=200 --format=json \
  > "$CLAUDE_JOB_DIR/tmp/gateway-4xx.json"
```

If gcloud is not authenticated, ask the operator to run `! gcloud auth login` and retry. Do not proceed on device logs alone — they cannot tell you the status code.

- [ ] **Step 5: Repeat Steps 2–4 signed in as Sparemate**

`sparemate-admin@veyviz.com`. Recordings fails differently on this tenant, so both captures are needed.

- [ ] **Step 6: Write the deliverable**

Create `docs/mobile-v1/piece-a-observed-failures.md` with exactly this shape, one row per observation, and **no** speculation in the last column — write "unknown" where the logs do not say:

```markdown
# Piece A — what the running system actually returns

Captured <date> from `RZ8RB02EZ6B`, package `ai.veyviz.mobile.next.preview`
versionName `<x>` versionCode `<y>`, against `https://app.veyviz.com`.
Nothing here is inferred; every status came from an api-gateway access log line.

| Screen        | Tenant     | Request path                           | HTTP status | `code` in body | `detail` in body |
| ------------- | ---------- | -------------------------------------- | ----------- | -------------- | ---------------- |
| Plates        | kgf-studio | GET /api/mobile/v1/lpr/visits          |             |                |                  |
| Plates        | sparemate  | GET /api/mobile/v1/lpr/visits          |             |                |                  |
| Notifications | kgf-studio | GET /api/mobile/v1/notifications       |             |                |                  |
| Notifications | sparemate  | GET /api/mobile/v1/notifications       |             |                |                  |
| Recordings    | kgf-studio | GET /api/mobile/v1/recordings          |             |                |                  |
| Recordings    | sparemate  | GET /api/mobile/v1/recordings          |             |                |                  |
| Alert still   | kgf-studio | GET /api/mobile/v1/alerts/<id>/preview |             |                |                  |
| Alert still   | sparemate  | GET /api/mobile/v1/alerts/<id>/preview |             |                |                  |

## Alert preview: where the 404 comes from

The app only requests a still when the alert row says `hasStill: true`, so every
row failing means the owner claims a snapshot exists and the media route cannot
serve it. Record which of the two it is:

- [ ] `alerts.mediaMetadata` refused (alert not found, camera not in scope, or no
      object ref on the row)
- [ ] metadata resolved but the object was not in storage
- [ ] unknown — could not tell from the logs

## Notes

<Anything observed that the table cannot hold. No conclusions that the captured
data does not support.>
```

- [ ] **Step 7: Stop the capture and scrub**

```bash
kill %1
grep -ci "<each test password>" "$CLAUDE_JOB_DIR/tmp/piece-a-capture.log"
```

Expected: `0` for each. If non-zero, that is a credential-leak defect — record it in the deliverable and stop.

- [ ] **Step 8: Commit**

```bash
git add docs/mobile-v1/piece-a-observed-failures.md
git commit -m "docs(mobile-v1): capture the real responses behind the four unexplained screen failures"
```

---

### Task 2: The gateway stops discarding owner-stated reason codes

**Files:**

- Modify: `services/api-gateway/src/common/problem.filter.ts:172-217`
- Test: `services/api-gateway/src/common/problem.filter.spec.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: a `problem+json` body whose top-level `code` is the string an owner service put on its `RpcException`. `libs/mobile-runtime/src/mobileApiClient.ts:303-315` already prefers this over the synthesised `HTTP_<status>`, so no client change is needed to receive it.

`mobile-experience` already throws `new RpcException({ statusCode: 404, code: 'MOBILE_SITE_NOT_FOUND' })` (`mobile-experience.service.ts:143`). The filter's `ProblemDetails` type already has a `code` field and already uses it for `IAM_UNAVAILABLE`. Only `tryMapRpcLikeException` fails to read it.

- [ ] **Step 1: Write the failing test**

Append to `services/api-gateway/src/common/problem.filter.spec.ts` — if the file does not exist, create it following the pattern of the sibling `*.spec.ts` files in that directory:

```ts
describe('owner-stated reason codes', () => {
  it('keeps the code an owner service put on an RpcException', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/preferences/site' });

    filter.catch({ statusCode: 404, code: 'MOBILE_SITE_NOT_FOUND' }, host);

    expect(host.response.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, code: 'MOBILE_SITE_NOT_FOUND' }),
    );
  });

  it('omits code when the owner did not state one', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/recordings' });

    filter.catch({ statusCode: 503, message: 'upstream unavailable' }, host);

    const problem = host.response.json.mock.calls[0][0];
    expect(problem.status).toBe(503);
    expect(problem.code).toBeUndefined();
  });

  it('ignores a non-string code so a Mongo numeric code cannot leak into the body', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/alerts' });

    filter.catch({ statusCode: 500, code: 11000 }, host);

    expect(host.response.json.mock.calls[0][0].code).toBeUndefined();
  });
});
```

`httpArgumentsHost` and `appI18n` are test helpers: `appI18n` is a stub whose `t`, `translateMessage`, `localeFromRequest` and `formatZodIssues` return their key or input; `httpArgumentsHost` returns an object with `switchToHttp()` yielding `getResponse()` (a jest-mocked `{ status: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(), json: jest.fn() }`), `getRequest()` yielding the given request, and a `response` property exposing that mock. Define them at the top of the describe block if the file does not already have them.

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/common/problem.filter.spec.ts --runInBand
```

Expected: FAIL — the first test reports `code: undefined`.

- [ ] **Step 3: Make it pass**

In `tryMapRpcLikeException`, after the existing `message` resolution and before the `return`:

```ts
const code = this.readCode(nested.code) ?? this.readCode(raw.code) ?? undefined;

return {
  status,
  problem: {
    type: `https://httpstatuses.com/${status}`,
    title: this.titleForStatus(status),
    status,
    detail: message ?? 'Unexpected error occurred.',
    instance,
    ...(code ? { code } : {}),
  },
};
```

And add the reader beside `readMessage`:

```ts
  // Owner services state a machine-readable reason on their RpcException. It is
  // the only thing the client can trust about *why* a request failed, so it must
  // survive the hop. A non-string `code` is a Mongo driver artifact, never a
  // reason — dropping it keeps a numeric error code out of the response body.
  private readCode(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(trimmed) ? trimmed : undefined;
  }
```

- [ ] **Step 4: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/api-gateway test -- --runTestsByPath src/common/problem.filter.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/api-gateway build
```

Expected: PASS, build clean.

- [ ] **Step 5: Commit**

```bash
git add services/api-gateway/src/common/problem.filter.ts services/api-gateway/src/common/problem.filter.spec.ts
git commit -m "fix(api-gateway): keep the reason code owner services already state"
```

---

### Task 3: The app stops inventing causes

**Files:**

- Create: `apps/mobile-next/src/features/shared/failureMessage.ts`
- Create: `apps/mobile-next/src/features/shared/failureMessage.test.mjs`
- Modify: `apps/mobile-next/src/features/dashboard/dashboardPolicy.ts:55-61`
- Modify: `apps/mobile-next/src/features/alerts/alertPolicy.ts:74-83`
- Modify: `apps/mobile-next/src/features/analytics/analyticsPolicy.ts:108-114`
- Modify: `apps/mobile-next/src/features/lnpr/lnprPolicy.ts:193-201`
- Modify: `apps/mobile-next/src/features/notifications/notificationPolicy.ts:62-73`
- Modify: `apps/mobile-next/src/features/live/livePresentation.ts:37-46`
- Modify: `apps/mobile-next/src/features/alerts/privateAlertMediaCache.ts:227-233`

**Interfaces:**

- Consumes: nothing at runtime. Task 2 makes the server-stated codes actually arrive, but this task is correct with or without it.
- Produces:

```ts
export type RequestFailure = { code: string; retryable?: boolean };
export function failureMessage(error: RequestFailure, subject: string): string;
```

`subject` is the plural noun the screen shows, capitalised, e.g. `'Alerts'`, `'Recordings'`, `'Live cameras'`, `'License plate activity'`.

Seven files each turn an HTTP status into a confident sentence, and they disagree with each other. `401` becomes "Your session has expired" on Plates and Notifications while four other screens work on the same session. The decision moves to one place; the seven callers keep their names and their nouns.

- [ ] **Step 1: Write the failing test**

Create `apps/mobile-next/src/features/shared/failureMessage.test.mjs`:

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { failureMessage } from './failureMessage.ts';

test('a server-stated session expiry is the only thing that may claim one', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_SESSION_EXPIRED' }, 'Alerts'),
    'Your session has expired. Sign in again.',
  );
});

test('a bare 401 does not claim the session expired', () => {
  const message = failureMessage({ code: 'HTTP_401', retryable: false }, 'Plates');
  assert.ok(!/expired/i.test(message));
  assert.ok(!/sign in/i.test(message));
  assert.equal(message, 'Plates could not be loaded. Retry.');
});

test('a stated permission denial names the account, not the session', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_PERMISSION_DENIED' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
});

test('a connection failure says so and offers the one action that helps', () => {
  for (const code of ['NETWORK_UNAVAILABLE', 'NETWORK_ERROR', 'REQUEST_TIMEOUT']) {
    assert.equal(
      failureMessage({ code, retryable: true }, 'Live cameras'),
      'Live cameras could not be loaded. Check your connection and retry.',
    );
  }
});

test('an unknown failure says what happened and nothing more', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_500', retryable: true }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
  assert.equal(
    failureMessage({ code: 'MOBILE_UPSTREAM_UNAVAILABLE', retryable: false }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
});

test('a subject that is grammatically singular still reads correctly', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Dashboard data'),
    'Dashboard data is not available for this account.',
  );
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd apps/mobile-next && node --test src/features/shared/failureMessage.test.mjs
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

Create `apps/mobile-next/src/features/shared/failureMessage.ts`:

```ts
export type RequestFailure = { code: string; retryable?: boolean };

const SESSION_EXPIRED = new Set(['MOBILE_SESSION_EXPIRED']);
const PERMISSION_DENIED = new Set(['MOBILE_PERMISSION_DENIED', 'HTTP_403']);
const CONNECTION = new Set(['NETWORK_UNAVAILABLE', 'NETWORK_ERROR', 'REQUEST_TIMEOUT']);
const PLURAL_SUBJECT = /s$/i;

/**
 * One decision about what a failed request is allowed to say.
 *
 * A status code is not a diagnosis. `401` used to become "Your session has
 * expired" on every screen that met one, which is how Plates and Notifications
 * came to contradict four working screens running on the same session. Only a
 * reason the server actually states may name a cause; everything else says what
 * happened and offers the one action that might help.
 */
export function failureMessage(error: RequestFailure, subject: string): string {
  const verb = PLURAL_SUBJECT.test(subject) ? 'are' : 'is';
  if (SESSION_EXPIRED.has(error.code)) return 'Your session has expired. Sign in again.';
  if (PERMISSION_DENIED.has(error.code)) {
    return `${subject} ${verb} not available for this account.`;
  }
  if (CONNECTION.has(error.code)) {
    return `${subject} could not be loaded. Check your connection and retry.`;
  }
  return `${subject} could not be loaded. Retry.`;
}
```

- [ ] **Step 4: Run the tests again**

```bash
cd apps/mobile-next && node --test src/features/shared/failureMessage.test.mjs
```

Expected: PASS, 6/6.

- [ ] **Step 5: Delegate the seven callers**

Replace each mapper body with a delegation, keeping its exported name and signature so no call site changes. Add `import { failureMessage } from '../shared/failureMessage';` to each file (`'../shared/failureMessage'` from `features/<domain>/`).

`dashboardPolicy.ts`:

```ts
export function dashboardFailureMessage(error: DashboardFailure) {
  return failureMessage(error, 'Dashboard data');
}
```

`alertPolicy.ts`:

```ts
export function alertFailureMessage(error: Pick<MobileApiError, 'code' | 'retryable'>) {
  return failureMessage(error, 'Alerts');
}
```

`analyticsPolicy.ts`:

```ts
export function analyticsFailureMessage(error: { code: string; retryable: boolean }): string {
  return failureMessage(error, 'Analytics');
}
```

`lnprPolicy.ts`:

```ts
export function lnprFailureMessage(error: { code: string; retryable: boolean }) {
  return failureMessage(error, 'License plate activity');
}
```

`notificationPolicy.ts`:

```ts
export function notificationFailureMessage(code: string) {
  return failureMessage({ code }, 'Notifications');
}
```

`livePresentation.ts`:

```ts
export function liveFailureMessage(error: LiveFailure) {
  return failureMessage(error, 'Live cameras');
}
```

And in `privateAlertMediaCache.ts`, the 404 branch stops diagnosing. A 404 from a media route means "I could not serve this", not "no picture was ever taken" — the alert row's own `state`/`hasStill` is what says whether evidence exists:

```ts
if (status === 404)
  return failure(
    'MOBILE_MEDIA_UNAVAILABLE',
    kind === 'preview' ? 'This still could not be loaded.' : 'This video could not be loaded.',
    false,
    status,
  );
```

- [ ] **Step 6: Update the tests that asserted the old copy**

```bash
cd apps/mobile-next && npx pnpm@9.12.3 test 2>&1 | tail -40
```

Every failure will be an exact-string assertion on a message this task deliberately changed. Update each expected string to the new one. Do **not** relax an assertion to a regex or delete it — the point of these tests is that the copy is pinned.

- [ ] **Step 7: Run the full mobile gate**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-next typecheck
npx pnpm@9.12.3 --filter @veyviz/mobile-next test
```

Expected: both clean.

- [ ] **Step 8: Commit**

```bash
git add apps/mobile-next/src/features
git commit -m "fix(mobile-next): stop naming causes the server did not state"
```

---

### Task 4: A day window that knows what timezone it is in

**Files:**

- Create: `services/mobile-experience/src/dayWindow.ts`
- Test: `services/mobile-experience/src/dayWindow.spec.ts`

**Interfaces:**

- Consumes: nothing.
- Produces:

```ts
export function resolveTimezone(
  siteTimezone: string | undefined,
  deviceTimezone: string | undefined,
): string;
export function todayWindow(now: Date, timeZone: string): { from: number; to: number };
```

`from` and `to` are epoch milliseconds; `from` is the instant of midnight in `timeZone` and `to` is `now`.

"Everything raised today at this site" needs an anchor, and a site has none today. This is the pure part of the answer, testable without a service.

- [ ] **Step 1: Write the failing test**

Create `services/mobile-experience/src/dayWindow.spec.ts`:

```ts
import { resolveTimezone, todayWindow } from './dayWindow';

describe('resolveTimezone', () => {
  it('prefers the site timezone', () => {
    expect(resolveTimezone('Asia/Kolkata', 'Europe/London')).toBe('Asia/Kolkata');
  });

  it('falls back to the device timezone when the site has none', () => {
    expect(resolveTimezone(undefined, 'Europe/London')).toBe('Europe/London');
  });

  it('falls back to UTC when neither is known', () => {
    expect(resolveTimezone(undefined, undefined)).toBe('UTC');
  });

  it('rejects a timezone the platform cannot resolve rather than trusting it', () => {
    expect(resolveTimezone('Mars/Olympus', 'Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(resolveTimezone(undefined, '"; DROP TABLE sites; --')).toBe('UTC');
  });
});

describe('todayWindow', () => {
  it('starts at local midnight, not UTC midnight', () => {
    // 02:00 UTC on 26 Jul is 07:30 on 26 Jul in Kolkata, so today began at
    // 18:30 UTC on the 25th.
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'Asia/Kolkata')).toEqual({
      from: Date.parse('2026-07-25T18:30:00.000Z'),
      to: now.getTime(),
    });
  });

  it('is the plain UTC day in UTC', () => {
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'UTC')).toEqual({
      from: Date.parse('2026-07-26T00:00:00.000Z'),
      to: now.getTime(),
    });
  });

  it('handles a zone behind UTC, where local today started later than UTC today', () => {
    // 02:00 UTC on 26 Jul is 22:00 on 25 Jul in New York.
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'America/New_York')).toEqual({
      from: Date.parse('2026-07-25T04:00:00.000Z'),
      to: now.getTime(),
    });
  });

  it('returns an empty-but-valid window exactly at local midnight', () => {
    const now = new Date('2026-07-25T18:30:00.000Z'); // 00:00 in Kolkata
    const window = todayWindow(now, 'Asia/Kolkata');
    expect(window.from).toBe(now.getTime());
    expect(window.to).toBe(now.getTime());
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/dayWindow.spec.ts --runInBand
```

Expected: FAIL — cannot find module `./dayWindow`.

- [ ] **Step 3: Write the implementation**

Create `services/mobile-experience/src/dayWindow.ts`:

```ts
const DEFAULT_TIMEZONE = 'UTC';

function usable(timeZone: string | undefined): timeZone is string {
  const candidate = timeZone?.trim();
  if (!candidate) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
}

/**
 * The site is authoritative about its own day. Until sites carry a timezone the
 * device is the next best witness — an operator standing at the site is in the
 * site's timezone — and UTC is the last resort, chosen because it is wrong
 * predictably rather than wrong invisibly.
 */
export function resolveTimezone(
  siteTimezone: string | undefined,
  deviceTimezone: string | undefined,
): string {
  if (usable(siteTimezone)) return siteTimezone;
  if (usable(deviceTimezone)) return deviceTimezone;
  return DEFAULT_TIMEZONE;
}

/**
 * Today, in the given zone, as an epoch-millisecond window.
 *
 * ponytail: the zone's offset is read at `now`, so a day containing a DST
 * transition is off by the transition size (usually an hour) until the
 * transition passes. Reading the offset at the candidate midnight instead would
 * fix it; no target site observes DST today.
 */
export function todayWindow(now: Date, timeZone: string): { from: number; to: number } {
  const zone = usable(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);

  // The wall clock in `zone`, read as if it were UTC. Subtracting the real
  // instant gives the zone's offset without hard-coding a table.
  const wallClock = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    // Some ICU builds render midnight as hour 24 under hour12: false.
    part('hour') % 24,
    part('minute'),
    part('second'),
  );
  const offsetMs = wallClock - Math.floor(now.getTime() / 1000) * 1000;
  const localMidnight = Date.UTC(part('year'), part('month') - 1, part('day'));
  return { from: localMidnight - offsetMs, to: now.getTime() };
}
```

- [ ] **Step 4: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/dayWindow.spec.ts --runInBand
```

Expected: PASS, 8/8.

- [ ] **Step 5: Commit**

```bash
git add services/mobile-experience/src/dayWindow.ts services/mobile-experience/src/dayWindow.spec.ts
git commit -m "feat(mobile-experience): resolve a site's local day window"
```

---

### Task 5: Sites can carry a timezone

**Files:**

- Create: `libs/shared/src/domain/timezone.ts`
- Modify: `libs/shared/src/domain/site.ts`
- Modify: `libs/shared/src/domain/ai-rule-criteria.ts:15-25`
- Modify: `services/mobile-experience/src/contracts.ts:288-294`
- Modify: `services/mobile-experience/src/projection.ts:58-64`
- Test: `services/mobile-experience/src/projection.spec.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: `IanaTimezoneSchema` from `@veyviz/shared`; `SiteModel.timezone?: string`; `projectSite(row).timezone?: string`.

The validator already exists as `AiRuleTimezoneSchema`, so this reuses it rather than writing a second one. Populating the field per site is a registration task that follows separately — nothing here requires it, and until it happens Task 4's device fallback carries the load.

- [ ] **Step 1: Write the failing test**

Append to `services/mobile-experience/src/projection.spec.ts`:

```ts
describe('projectSite timezone', () => {
  it('carries a site timezone through when the owner has one', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' })).toMatchObject({
      id: 'site-a',
      timezone: 'Asia/Kolkata',
    });
  });

  it('accepts the camelCase spelling an owner may use', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A', timeZone: 'Europe/London' })).toMatchObject({
      timezone: 'Europe/London',
    });
  });

  it('omits the field entirely when the site has none', () => {
    expect(projectSite({ id: 'site-a', name: 'Site A' }).timezone).toBeUndefined();
  });
});
```

Add `projectSite` to the file's existing import from `./projection`.

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/projection.spec.ts --runInBand
```

Expected: FAIL — `projectedSiteSchema` is `.strict()`, so the first two cases throw on an unrecognised key.

- [ ] **Step 3: Add the shared validator**

Create `libs/shared/src/domain/timezone.ts`:

```ts
import { z } from 'zod';

export const IanaTimezoneSchema = z
  .string()
  .min(1)
  .refine((timezone) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      return true;
    } catch {
      return false;
    }
  }, 'Invalid IANA timezone');
```

In `libs/shared/src/domain/ai-rule-criteria.ts`, replace the inline definition at lines 15-25 with a re-export so there is exactly one validator:

```ts
import { IanaTimezoneSchema } from './timezone';

export const AiRuleTimezoneSchema = IanaTimezoneSchema;
```

Export the new module from `libs/shared`'s barrel alongside the other `domain/*` exports.

- [ ] **Step 4: Add the field to a site**

`libs/shared/src/domain/site.ts`:

```ts
import { z } from 'zod';

import { IdSchema } from './ids';
import { IanaTimezoneSchema } from './timezone';

export const SiteSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  groupId: z.string().optional(),
  // A site's own day. Everything a mobile screen calls "today" is anchored to
  // this; without it the server falls back to the device and then to UTC.
  timezone: IanaTimezoneSchema.optional(),
});
```

`services/mobile-experience/src/contracts.ts:288`:

```ts
export const projectedSiteSchema = z
  .object({
    id: optionalBoundedString,
    name: optionalBoundedString,
    groupId: optionalBoundedString,
    timezone: optionalBoundedString,
  })
  .strict();
```

`services/mobile-experience/src/projection.ts:58`:

```ts
export function projectSite(row: Record<string, unknown>) {
  return projectedSiteSchema.parse({
    id: stringField(row, 'id', '_id', 'siteId'),
    name: stringField(row, 'name', 'displayName', 'label'),
    groupId: stringField(row, 'groupId'),
    timezone: stringField(row, 'timezone', 'timeZone'),
  });
}
```

- [ ] **Step 5: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/shared test
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/projection.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/mobile-experience build
```

Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add libs/shared/src services/mobile-experience/src/contracts.ts services/mobile-experience/src/projection.ts services/mobile-experience/src/projection.spec.ts
git commit -m "feat(shared): let a site declare its own timezone"
```

---

### Task 6: The device reports its timezone

**Files:**

- Modify: `libs/contracts/src/mobile-v1.ts:5-16`
- Modify: `libs/mobile-runtime/src/veyvizPorts.ts:585-590`
- Modify: `services/mobile-experience/src/contracts.ts` (`mobileListQuerySchema`)
- Test: `libs/contracts/src/mobile-v1-p0.contract.test.mjs`

**Interfaces:**

- Consumes: nothing.
- Produces: `MobileV1ListQuery.timezone?: string`, arriving at `MobileListRequest.query.timezone` in mobile-experience. The gateway needs no change — `mobile-experience.client.ts:555` forwards the whole `query` object.

Until sites carry a timezone, this is what stops "today" meaning "today in UTC" for users five and a half hours ahead of it. Additive and optional: an older client that does not send it still works.

- [ ] **Step 1: Write the failing test**

Append to `libs/contracts/src/mobile-v1-p0.contract.test.mjs`:

```js
test('the list query accepts an optional device timezone', () => {
  assert.equal(
    MobileV1ListQuerySchema.parse({ siteId: 'site-a', timezone: 'Asia/Kolkata' }).timezone,
    'Asia/Kolkata',
  );
  assert.equal(MobileV1ListQuerySchema.parse({ siteId: 'site-a' }).timezone, undefined);
});

test('the list query rejects a timezone long enough to be a payload', () => {
  assert.throws(() =>
    MobileV1ListQuerySchema.parse({ siteId: 'site-a', timezone: 'x'.repeat(65) }),
  );
});
```

Add `MobileV1ListQuerySchema` to the file's existing `@veyviz/contracts` import.

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd libs/contracts && node --test src/mobile-v1-p0.contract.test.mjs
```

Expected: FAIL — `MobileV1ListQuerySchema` is `.strict()` and rejects `timezone`.

- [ ] **Step 3: Add the field**

`libs/contracts/src/mobile-v1.ts:5`:

```ts
export const MobileV1ListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    siteId: z.string().trim().min(1).max(160).optional(),
    floorId: z.string().trim().min(1).max(160).optional(),
    zoneId: z.string().trim().min(1).max(160).optional(),
    cameraId: z.string().trim().min(1).max(160).optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    to: z.coerce.number().int().nonnegative().optional(),
    // What the device believes its timezone is. A hint the server may use to
    // anchor "today" when the site has not declared one — never a permission
    // claim, and never trusted without validation.
    timezone: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
```

Mirror the same optional field on `mobileListQuerySchema` in `services/mobile-experience/src/contracts.ts` so the RPC request validates.

`libs/mobile-runtime/src/veyvizPorts.ts:585`:

```ts
    // The owner-provided snapshot is the bounded dashboard aggregation.
    getDashboard: (session, siteId) =>
      mapDashboardResponse(
        clientFor(session).request<unknown>(
          withQuery('/api/mobile/v1/dashboard', {
            siteId: clean(siteId),
            timezone: deviceTimezone(),
          }),
        ),
      ),
```

with, beside the other module-level helpers in that file:

```ts
// The device's own timezone, offered to the server so "today" means today
// here. Undefined on any runtime that cannot answer — the server falls back.
function deviceTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
```

`withQuery` already drops undefined values; confirm this by reading it before relying on it, and filter explicitly if it does not.

- [ ] **Step 4: Run the tests again**

```bash
cd libs/contracts && node --test src/mobile-v1-p0.contract.test.mjs
cd ../.. && npx pnpm@9.12.3 --filter @veyviz/mobile-runtime test
npx pnpm@9.12.3 --filter @veyviz/mobile-next typecheck
```

Expected: contract tests pass; the mobile-runtime suite will fail one assertion in `apps/mobile-next/src/quality/releaseCoverage.unit.test.ts:192` that pins the dashboard URL. Update it to the new URL including the timezone parameter — that test exists precisely to notice this.

- [ ] **Step 5: Commit**

```bash
git add libs/contracts/src libs/mobile-runtime/src/veyvizPorts.ts services/mobile-experience/src/contracts.ts apps/mobile-next/src/quality/releaseCoverage.unit.test.ts
git commit -m "feat(mobile): report the device timezone with the dashboard request"
```

---

### Task 7: The dashboard sends today's alert total

**Files:**

- Modify: `services/mobile-experience/src/mobile-experience.service.ts:580-745` (`dashboard`)
- Modify: `services/mobile-experience/src/mobile-experience.service.ts:1570-1653` (`P0DashboardSource`, `p0Dashboard`)
- Test: `services/mobile-experience/src/mobile-experience.service.spec.ts`

**Interfaces:**

- Consumes: `resolveTimezone`, `todayWindow` from `./dayWindow` (Task 4); `projectSite(row).timezone` (Task 5); `request.query.timezone` (Task 6).
- Produces: `p0.alerts.total` = every alert raised at the selected site since local midnight, and `p0.recordings.total` = the owner's total for the current scope. `apps/mobile-next/src/features/dashboard/dashboardPolicy.ts:30` already renders `0` as `"0"` and only says "Not available" when `total` is `undefined`, so no app change is needed.

The tile answers "has anything happened today?" — everything raised since midnight, handled or not. A day where the team handled forty alerts must not read the same as a quiet day.

The window goes to a **dedicated** `alertStats` call rather than onto `dashboardAlertsRequest.query`. Putting `from`/`to` on the shared request would silently narrow the "recent incidents" list too, and that list is deliberately unwindowed.

- [ ] **Step 1: Write the failing test**

Append to `services/mobile-experience/src/mobile-experience.service.spec.ts`, following the existing harness in that file for stubbing `clients.send`:

```ts
describe('dashboard totals', () => {
  it('counts every alert raised today at the site, not just the ones it lists', async () => {
    const send = stubOwnerClients({
      alertStats: ({ from, to }) => ({
        total: 40,
        byStatus: {},
        bySeverity: {},
        byCategory: {},
        from,
        to,
      }),
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
    });

    const result = await service.dashboard(listRequest({ siteId: 'site-a' }));

    expect(result.p0.alerts.total).toBe(40);
    expect(result.p0.alerts.completeness).toBe('complete');
  });

  it('reports a quiet day as zero, not as unavailable', async () => {
    stubOwnerClients({ alertStats: () => ({ total: 0 }), alerts: [] });

    const result = await service.dashboard(listRequest({ siteId: 'site-a' }));

    expect(result.p0.alerts.total).toBe(0);
    expect(result.p0.alerts.availability).toBe('empty');
    expect(result.p0.alerts.completeness).toBe('complete');
  });

  it('anchors the window to the site timezone, not to UTC', async () => {
    const calls: Array<{ from?: number; to?: number }> = [];
    stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: (payload) => {
        calls.push({ from: payload.from, to: payload.to });
        return { total: 3 };
      },
    });
    jest.setSystemTime(new Date('2026-07-26T02:00:00.000Z'));

    await service.dashboard(listRequest({ siteId: 'site-a' }));

    const windowed = calls.find((call) => call.from !== undefined);
    expect(windowed?.from).toBe(Date.parse('2026-07-25T18:30:00.000Z'));
  });

  it('falls back to the device timezone when the site declares none', async () => {
    const calls: Array<{ from?: number }> = [];
    stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A' }],
      alertStats: (payload) => {
        calls.push({ from: payload.from });
        return { total: 3 };
      },
    });
    jest.setSystemTime(new Date('2026-07-26T02:00:00.000Z'));

    await service.dashboard(listRequest({ siteId: 'site-a', timezone: 'Asia/Kolkata' }));

    expect(calls.find((call) => call.from !== undefined)?.from).toBe(
      Date.parse('2026-07-25T18:30:00.000Z'),
    );
  });

  it('leaves the total absent rather than guessing when the count fails', async () => {
    stubOwnerClients({
      alertStats: () => {
        throw new Error('owner down');
      },
    });

    const result = await service.dashboard(listRequest({ siteId: 'site-a' }));

    expect(result.p0.alerts.total).toBeUndefined();
    expect(result.p0.alerts.completeness).toBe('unavailable');
  });

  it('does not narrow the recent incident list to today', async () => {
    const listCalls: Array<Record<string, unknown>> = [];
    stubOwnerClients({
      alerts: (query) => {
        listCalls.push(query);
        return [alertRow('alert-1'), alertRow('alert-2')];
      },
      alertStats: () => ({ total: 40 }),
    });

    await service.dashboard(listRequest({ siteId: 'site-a' }));

    expect(listCalls[0]?.from).toBeUndefined();
    expect(listCalls[0]?.to).toBeUndefined();
  });

  it('reports the recordings total the owner gave, not silence', async () => {
    stubOwnerClients({ recordings: { rows: [recordingRow('rec-1')], total: 12 } });

    const result = await service.dashboard(listRequest({ siteId: 'site-a' }));

    expect(result.p0.recordings.total).toBe(12);
  });
});
```

If `mobile-experience.service.spec.ts` has no reusable `stubOwnerClients` / `listRequest` / `alertRow` / `recordingRow` helper, write them at the top of this describe block against the existing `clients.send` mock the file already sets up — do not invent a new harness for the whole file.

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/mobile-experience.service.spec.ts --runInBand -t "dashboard totals"
```

Expected: FAIL — `p0.alerts.total` is `undefined` in every case.

- [ ] **Step 3: Count today's alerts**

Add a private method beside `alertsForCameraIds`:

```ts
  /**
   * How many alerts were raised at this scope today. Deliberately a separate
   * owner call rather than a window on the dashboard's alert list request: the
   * list is the recent-incidents preview and must stay unwindowed, and the tile
   * answers a different question — "has anything happened today?" — which a
   * five-row preview cannot answer.
   */
  private async alertsRaisedInWindow(
    request: MobileListRequest,
    cameraIds: string[],
    window: { from: number; to: number },
  ): Promise<number | undefined> {
    if (cameraIds.length === 0) return 0;
    try {
      const stats = await this.clients.send<unknown>('alerts', OWNER_COMMANDS.alertStats, {
        tenantId: request.tenantId,
        cameraIds,
        severity: 'all',
        floorId: request.query.floorId,
        zoneId: request.query.zoneId,
        from: window.from,
        to: window.to,
      });
      const total = projectAlertAggregate(stats, request.tenantId).total;
      return typeof total === 'number' && Number.isFinite(total) ? total : undefined;
    } catch {
      return undefined;
    }
  }
```

- [ ] **Step 4: Resolve the timezone and wire both totals in**

In `dashboard()`, add a sixth promise to the existing `Promise.allSettled` so the site lookup costs no extra round trip. Immediately after the `lprPromise` declaration:

```ts
// The site's own day is what the alert tile counts. `sites()` already exists
// and hits topology, which this method calls anyway; a failure here degrades
// to the device timezone rather than failing the dashboard.
const sitesPromise = request.query.siteId
  ? this.sites(request).catch(() => [])
  : Promise.resolve([]);
```

Add `sitesPromise` as the sixth entry of the `Promise.allSettled` array and `sites` as the sixth destructured result. Then, after `recordingRows` is computed:

```ts
const siteTimezone =
  sites.status === 'fulfilled'
    ? sites.value.find((site) => site.id === request.query.siteId)?.timezone
    : undefined;
const window = todayWindow(new Date(), resolveTimezone(siteTimezone, request.query.timezone));
const alertsTodayTotal = alertsAuthorized
  ? await this.alertsRaisedInWindow(request, alertCameraIds, window)
  : undefined;
const recordingsTotal =
  recordings.status === 'fulfilled' ? ownerTotal(recordings.value) : undefined;
```

with a small reader beside the other module-level helpers in the file:

```ts
function ownerTotal(value: unknown): number | undefined {
  const total = asRecord(asRecord(value)?.meta)?.total;
  return typeof total === 'number' && Number.isFinite(total) ? total : undefined;
}
```

Add both to the `legacy` object, next to `activeAlerts`:

```ts
      alertsTodayTotal,
      recordingsTotal,
```

Import `resolveTimezone` and `todayWindow` from `./dayWindow` at the top of the file.

- [ ] **Step 5: Pass the totals through the P0 projection**

Extend `P0DashboardSource` (line 1570-ish):

```ts
  alertsTodayTotal?: number;
  recordingsTotal?: number;
```

and replace the two sections at lines 1623-1630. Note that `returned` is clamped to `total`: the recent-incidents preview is unwindowed, so on a quiet day it can hold yesterday's rows while today's total is legitimately zero, and a section claiming `returned: 5, total: 0` would fail the contract's own arithmetic.

```ts
    alerts: section(
      legacy.alertsTodayTotal === undefined
        ? 'unavailable'
        : legacy.alertsTodayTotal === 0
          ? 'empty'
          : 'available',
      legacy.alertsTodayTotal === undefined
        ? legacy.recentIncidents.length
        : Math.min(legacy.recentIncidents.length, legacy.alertsTodayTotal),
      legacy.alertsTodayTotal,
      legacy.alertsTodayTotal === undefined ? 'owner_unavailable' : undefined,
      legacy.alertsTodayTotal === undefined ? 'unavailable' : 'complete',
    ),
    recordings: section(
      legacy.recordingsTotal === undefined
        ? 'unavailable'
        : legacy.recordingsTotal === 0
          ? 'empty'
          : 'available',
      legacy.recordingsTotal === undefined
        ? legacy.recentRecordings.length
        : Math.min(legacy.recentRecordings.length, legacy.recordingsTotal),
      legacy.recordingsTotal,
      legacy.recordingsTotal === undefined ? 'owner_unavailable' : undefined,
      legacy.recordingsTotal === undefined ? 'unavailable' : 'complete',
    ),
```

- [ ] **Step 6: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runInBand
npx pnpm@9.12.3 --filter @veyviz/mobile-experience build
```

Expected: the new block passes and the existing suite stays green. Existing assertions that expected `alerts.availability === 'unavailable'` on a populated dashboard are asserting the defect — update them to the new value and leave a comment saying why.

- [ ] **Step 7: Confirm the app needs no change**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-next test:unit -- --runInBand -t "dashboard"
```

`dashboardTotalLabel` already returns `'0'` for a zero total. If any mobile test asserts "Not available" for a section that now carries a total, it is asserting the defect — update it.

- [ ] **Step 8: Commit**

```bash
git add services/mobile-experience/src apps/mobile-next/src
git commit -m "feat(mobile-experience): send today's alert total and the recordings total"
```

---

### Task 8: Alert stills

**Files:** determined by Task 1. Candidates, in the order the evidence will point at them:

- `services/alerts/src/**` — if `alerts.mediaMetadata` refuses a request the row's own flags say should succeed.
- `services/mobile-experience/src/projection.ts:110` — if `snapshotUrl`/`previewObjectRef` is set on rows whose object was never uploaded, `hasPreview` is lying and must be derived from something truthful.
- `services/api-gateway/src/api/media/media.service.ts:145-182` — if metadata resolves and the object fetch is what fails.

**Interfaces:**

- Consumes: `docs/mobile-v1/piece-a-observed-failures.md` from Task 1; the copy change in Task 3 has already landed.
- Produces: either a served still, or an alert row that honestly reports `state: 'missing'` and `hasStill: false` so the app never asks.

**This task cannot be started before Task 1.** Its findings decide which file above is wrong. Writing code here from the current evidence would be a guess.

- [ ] **Step 1: Read the diagnosis and state the root cause in one sentence**

Read `docs/mobile-v1/piece-a-observed-failures.md`. Write the root cause into the task's commit message body. If the document says "unknown", go back to Task 1 rather than proceeding.

- [ ] **Step 2: Write a failing test at the layer the diagnosis names**

The test asserts the corrected behaviour for the exact case observed on the device. If the owner claims a snapshot that is not in storage, the test is in `services/mobile-experience/src/projection.spec.ts` and reads:

```ts
it('does not claim a still exists when the owner has no object reference', () => {
  const projected = projectAlert({
    tenantId: 'tenant-a',
    id: 'alert-1',
    cameraId: 'camera-1',
    occurredAt: 1780000000000,
    snapshotUrl: '',
  });
  expect(projected.hasPreview).toBe(false);
  expect(projected.snapshotUrl).toBeUndefined();
});
```

If instead the media route is at fault, the test belongs in `services/api-gateway/src/api/media/media.service.spec.ts` and asserts the route serves an object the metadata call resolved.

- [ ] **Step 3: Run it to verify it fails**

Run the focused test for whichever file Step 2 chose. Expected: FAIL, reproducing the device symptom in a test.

- [ ] **Step 4: Fix the layer the diagnosis named, and no other**

The smallest change that makes the test pass. Do not "also" harden the neighbouring layers — a second speculative change here hides which one was actually broken.

- [ ] **Step 5: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/<affected-package> test -- --runInBand
npx pnpm@9.12.3 --filter @veyviz/<affected-package> build
```

- [ ] **Step 6: Commit**

```bash
git add <the changed files>
git commit -m "fix(<package>): serve alert stills the alert row claims exist

Root cause: <one sentence from Step 1>.
Observed: docs/mobile-v1/piece-a-observed-failures.md"
```

---

### Task 9: Recordings, on both tenants

**Files:** determined by Task 1. This is two defects wearing one symptom.

- KGF, 403: no code change. The account lacks `recording.files.read`, which `services/api-gateway/src/api/mobile/mobile-read.controller.ts:452` requires. This is an IAM role change and a deployment action.
- Sparemate, retryable upstream failure: the recordings service or its RPC is erroring, and the real error is in Task 1's capture.

**Interfaces:**

- Consumes: `docs/mobile-v1/piece-a-observed-failures.md`.
- Produces: a working Recordings screen on both tenants, or — for the half that needs a deployment — a written, reviewable change plus an explicit statement that it is unverified until deployed.

**This task cannot be started before Task 1.**

- [ ] **Step 1: Confirm the KGF failure is the permission and not something else**

The capture must show `403` with a permission-denial reason, not `404` (the availability guard) or `401`. If it shows anything else, this half of the task is misdiagnosed and needs its own investigation.

- [ ] **Step 2: Write the IAM change down without applying it**

Record in `docs/mobile-v1/piece-a-observed-failures.md`, under a new "Required IAM change" heading: the tenant, the account, the exact permission `recording.files.read`, and the role it should be attached to. Do not mutate IAM, Keycloak, Secret Manager or any cloud resource — the release verdict is `NOT_READY` and this plan authorises no deployment. Flag to the user that verification of this half needs their approval to deploy.

- [ ] **Step 3: Write the failing test for the Sparemate half**

Against whatever the capture names. If the recordings owner returns an error for a query mobile-experience builds wrongly, the test belongs in `services/mobile-experience/src/mobile-experience.service.spec.ts` and asserts the corrected owner payload. If the owner itself is erroring, the test belongs in `services/recordings/src/**` and reproduces the error from the captured request.

- [ ] **Step 4: Run it to verify it fails**

Focused test on the affected package. Expected: FAIL, reproducing the captured error.

- [ ] **Step 5: Fix it**

Smallest change that makes the test pass.

- [ ] **Step 6: Run the tests again**

```bash
npx pnpm@9.12.3 --filter @veyviz/<affected-package> test -- --runInBand
npx pnpm@9.12.3 --filter @veyviz/<affected-package> build
```

- [ ] **Step 7: Commit**

```bash
git add <the changed files> docs/mobile-v1/piece-a-observed-failures.md
git commit -m "fix(<package>): repair the recordings failure observed on sparemate

Root cause: <one sentence>.
KGF's separate 403 is an IAM grant, recorded but not applied."
```

---

### Task 10: Prove it on the device

**Files:**

- Modify: `docs/mobile-v1/f22-device-session.md` (record the verdict)
- Modify: `context/CURRENT_TASK.md` (a new entry at the top)

**Interfaces:**

- Consumes: every preceding task.
- Produces: a recorded verdict, and an honest statement of anything still unverified.

Two of the five items — the KGF permission grant, and whatever Task 9 turns up if it needs a deployed service — cannot be proven from an APK alone. Say so rather than implying a full pass.

- [ ] **Step 1: Run every gate before touching the phone**

```bash
npx pnpm@9.12.3 --filter @veyviz/mobile-next typecheck
npx pnpm@9.12.3 --filter @veyviz/mobile-next test:all
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test
npx pnpm@9.12.3 --filter @veyviz/api-gateway test
npx pnpm@9.12.3 --filter @veyviz/contracts test
npx pnpm@9.12.3 --filter @veyviz/mobile-runtime test
git diff --check
```

Expected: all clean. Do not build an APK over a failing gate.

- [ ] **Step 2: Build the candidate from the short-path worktree**

Windows CMake path limits break the build in the normal worktree. Build from `E:/vzb`, per `mobile-next-android-build-needs-short-path`:

```bash
node tools/mobile-next/build-android-candidate.mjs
```

Record the APK SHA-256, versionName, versionCode and the exact commit.

- [ ] **Step 3: Install and run both tenant passes**

One APK, no rebuild between tenants. Follow `docs/mobile-v1/f22-device-session.md`. Passwords typed with `adb shell input text`, never screenshotted.

Check specifically, on each tenant:

- Dashboard alert tile shows a number, and on a quiet day that number is `0` — not "Not available".
- Alert list thumbnails load, or say "No evidence was attached to this alert." with no failed request.
- Recordings loads (KGF only if the IAM grant was approved and deployed — otherwise record it as blocked, not failed).
- Plates and Notifications no longer claim the session expired while Live and Alerts work on the same session.

- [ ] **Step 4: Confirm no password reached the log**

```bash
adb logcat -d | grep -ci "<each test password>"
```

Expected: `0` for each.

- [ ] **Step 5: Record the verdict**

Append to `docs/mobile-v1/f22-device-session.md` and add a new dated entry at the top of `context/CURRENT_TASK.md` covering: the commit and APK hash, which of the five items passed on device, which are blocked on a deployment, and which failed. Do not write `MOBILE_DEVICE_GATE_PASSED` if anything is blocked — the run sheet's verdict is binary and a blocked item is not a pass.

- [ ] **Step 6: Remind the user to rotate both test passwords**

They are in this session's transcript regardless of outcome.

- [ ] **Step 7: Commit**

```bash
git add docs/mobile-v1/f22-device-session.md context/CURRENT_TASK.md
git commit -m "docs(mobile-v1): record the piece A device verification"
```

---

## Self-review

**Spec coverage**

| Spec item                                          | Task                                              |
| -------------------------------------------------- | ------------------------------------------------- |
| 1 — dashboard alert count, today, zero is a number | 4, 5, 6, 7                                        |
| 2 — alert stills                                   | 1 (diagnose), 3 (copy), 8 (fix)                   |
| 3 — recordings, both tenants                       | 1, 9                                              |
| 4 — Plates/Notifications 401                       | 1, 2, 3                                           |
| 5 — app asserts causes nobody told it              | 2 (server keeps the code), 3 (app stops guessing) |
| Timezone resolution order: site → device → UTC     | 4 (`resolveTimezone`), 5 (site), 6 (device)       |
| Strictly additive contract changes                 | 5, 6 — every added field optional                 |
| Testing: unit / contract / service / device        | 3, 6, 7, 10                                       |

**Known gap, stated rather than hidden:** the spec's "endpoints state a reason code on failure" is delivered here only as "the gateway stops discarding the codes owners already state" (Task 2). Making _every_ mobile endpoint state a code is a much larger change, and until Task 1 says which endpoints are answering wrongly, adding codes wholesale would be decoration. If Task 1 shows an endpoint failing with no code at all, adding one is part of Task 8 or 9.

**Type consistency check:** `resolveTimezone(siteTimezone, deviceTimezone)` and `todayWindow(now, timeZone)` are used with those exact signatures in Task 7. `failureMessage(error, subject)` is used with that signature in all seven delegations. `P0DashboardSource.alertsTodayTotal` / `recordingsTotal` are declared in Task 7 Step 5 and populated in Task 7 Step 4 under the same names. `IanaTimezoneSchema` is created in Task 5 and consumed only there.
