# Mobile piece A — make the screens tell the truth

Design spec. 2026-07-25.

## Why this comes first

The next big mobile feature is push notification, and a notification's whole
job is to open something real. Today it would open a screen that says the
session expired, on a session that is demonstrably fine because four other
screens are working on it. Fixing what the screens report is what makes the
headline feature worth shipping.

This is the first of six sub-projects. The agreed order is A and B, then C,
then D, then E, with F immediately before E:

| #   | Piece                                       | Depends on |
| --- | ------------------------------------------- | ---------- |
| A   | The screens tell the truth — this spec      | nothing    |
| B   | Names instead of registration IDs           | nothing    |
| C   | Push notification opens the detail it names | A, B       |
| D   | Analytics reachable and worth reaching      | B          |
| E   | Full redesign on the four pillars           | A, B, D    |
| F   | Archive the current design                  | before E   |

## Scope

In scope, all of it reaching the backend as well as the app:

1. The Dashboard alert count shows today's number, and zero is a number.
2. Alert stills stop failing on every row, and say something true when there
   is no picture.
3. Recordings works, on both tenants.
4. Plates and Notifications stop claiming the session expired.
5. The app stops asserting causes nobody told it.

Not in scope: push delivery, the ID-to-name work, analytics, the redesign.
Each is its own spec.

## What is actually broken

### 1. The alert count is never sent

`services/mobile-experience/src/mobile-experience.service.ts:1623`:

```ts
alerts: section(
  legacy.recentIncidents.length ? 'partial' : 'unavailable',
  legacy.recentIncidents.length,
),
```

The third argument of `section()` is the total. It is never passed, so the
section carries no `total`, `completeness` falls to `partial`, and
`dashboardTotalLabel` in `apps/mobile-next/src/features/dashboard/dashboardPolicy.ts`
correctly prints "Not available". The app is not lying; it was told nothing.

The Recordings tile has the identical omission on the next line. The Incidents
tile does pass a total, which is why that one shows a number.

A working daily total already exists at `GET /api/mobile/v1/alerts/aggregate`,
returning `total` over a `from`/`to` window
(`MobileV1AlertAggregateSchema`, `libs/contracts/src/mobile-v1.ts`). The
Dashboard simply never calls it.

**Decision:** the tile counts every alert raised at the selected site since
midnight local time, handled or not. It answers "has anything happened today?",
which is the question someone opens the app to ask. A day where the team
handled forty alerts must not read the same as a quiet day.

**The timezone problem.** `libs/shared/src/domain/site.ts` defines a site as
`id`, `name`, `groupId`. There is no timezone anywhere on the site, so
"midnight at the site" currently has nothing to anchor to. Resolution order,
server-side:

1. the site's configured IANA timezone, once sites carry one — authoritative;
2. otherwise the IANA timezone the device reports, validated against
   `Intl.DateTimeFormat` the way `AiRuleTimezoneSchema` already does
   (`libs/shared/src/domain/ai-rule-criteria.ts:15`);
3. otherwise UTC.

The window is always computed on the server. The client never computes it, and
never receives a total it has to interpret. Adding the timezone field to sites
is a small additive schema change and belongs in this piece; populating it per
site is a registration task that can follow.

Accepted trade-off for step 2: two operators in different places would see
different numbers for the same site until step 1 exists. For an app whose user
is standing at the site, that is the better failure than a number that is
wrong for everybody.

### 2. Alert stills fail on every row

The app asks for a picture on every alert. The server answers 404. The app
prints "No still evidence is available." That message is a faithful rendering
of the response (`apps/mobile-next/src/features/alerts/privateAlertMediaCache.ts:170`),
and it is shown whether the picture was never captured or exists and could not
be fetched. Those are different facts with different remedies, and the operator
cannot tell them apart.

The root cause is upstream: the alert record offers three media URLs that are
present whether or not anything sits behind them
(`libs/mobile-runtime/src/canonicalModels.ts:57`):

```ts
export type CanonicalAlertDetail = {
  alert: CanonicalAlert;
  evidence: {
    previewPath: string;
    clipPath: string;
    downloadPath: string;
  };
};
```

There is nothing to check, so the app has no choice but to ask and fail.

The fix already exists one domain over. LPR models media as a state
(`libs/mobile-runtime/src/canonicalModels.ts:79`):

```ts
export type CanonicalLprMediaState = 'available' | 'restricted' | 'missing' | 'processing';
```

**Decision:** give alert evidence the same state, with the same four values and
the same optional `owner`/`reason` fields LPR already carries. Then:

- the list knows before it asks, so no request and no failed thumbnail per row;
- `missing` reads as "no image was captured", which is a fact about the world,
  not an apology;
- `processing` is a real state on this platform — the edge uploads a snapshot
  after the alert — and deserves saying so rather than looking broken;
- `restricted` separates a permissions problem from an absent file.

This also removes per-row network traffic on a screen that currently issues one
doomed request per visible alert.

### 3. Recordings fails two different ways

The device pass recorded one defect. It is two.

- **KGF: 403, "Access restricted".** The route requires
  `recording.files.read` (`services/api-gateway/src/api/mobile/mobile-read.controller.ts:452`).
  The account does not have it. This is an IAM change, not code.
- **Sparemate: retryable upstream failure, "temporarily unavailable".** The
  recordings service or its RPC is erroring. The actual error has not been
  captured yet.

Both need the live failure in hand before code is written. Neither is a mobile
defect.

### 4. Plates and Notifications claim the session expired

Not explained by source, and this spec does not guess.

What was ruled out: Plates is not switched off
(`mobileApi.lnprEnabled: true` in
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:80`).
Notifications requires `alerts.alerts.read`, the same permission the working
Alerts screen requires. A missing permission produces 403, not 401. The
availability guard produces 404, not 401
(`services/api-gateway/src/api/mobile/mobile-availability.guard.ts:99`).

First task is to capture the real response for both from the device, then fix
whichever layer is wrong. Until then, no fix is specified.

### 5. The app asserts causes nobody told it

Seven files each turn an HTTP status into a confident sentence: `dashboardPolicy.ts:56`,
`alertPolicy.ts:75`, `lnprPolicy.ts:194`, `notificationPolicy.ts:64`,
`analyticsPolicy.ts:109`, `cameraDetailPolicy.ts:172`, `livePresentation.ts:38`.
They are near-identical, and they are guesses. `401` becomes "Your session has
expired" even when the session is provably fine.

**Decision:** prefer a reason the server states; fall back to the status code.

Most of this is already built. The client already prefers `error.code` from the
response body over the synthesised `HTTP_<status>`
(`libs/mobile-runtime/src/mobileApiClient.ts:304-307`). Nothing populates that
field. So the work is mostly server-side, and the app change is deleting
duplicated guesswork rather than adding a layer.

Rules for the copy the app produces:

- Never name a cause the server did not state.
- When the cause is unknown, say what happened and offer the one action that
  might help. "Recordings could not be loaded. Retry." is honest; "Your session
  has expired" is a diagnosis.
- Zero is a value. Never render `0` as unavailable.
- Distinguish "there is none" from "I could not fetch it", everywhere, not just
  in alert media.

## Components and boundaries

| Unit                                   | Change                                                               |
| -------------------------------------- | -------------------------------------------------------------------- |
| `libs/shared` site schema              | additive optional IANA `timezone`                                    |
| `libs/contracts` mobile v1             | additive alert media state; additive dashboard `total`; reason codes |
| `libs/mobile-runtime` canonical models | alert evidence gains the LPR media state                             |
| `services/mobile-experience`           | dashboard passes today's total; alert evidence carries state         |
| `services/api-gateway`                 | endpoints state a reason code on failure                             |
| `apps/mobile-next` policy files        | one shared failure mapping; per-screen guessing deleted              |
| IAM / deployment                       | `recording.files.read` for the KGF account                           |

Contract changes stay strictly additive, as `mobile.v1.p0` requires. No existing
field changes meaning.

## Testing

- Unit: the dashboard total for a day with zero alerts renders `0`, not
  "Not available". Each alert media state renders its own message. The shared
  failure mapping prefers a server reason over the status code.
- Contract: the additive fields validate; absent fields still parse.
- Service: `mobile-experience` dashboard emits a total; the window is computed
  in the resolved timezone, including a site whose timezone is absent.
- Device: all five items confirmed on the Galaxy F22 across both tenants on one
  APK, per `docs/mobile-v1/f22-device-session.md`.

## What this needs, and from whom

- A device session to capture the Plates and Notifications responses. Nothing
  is designed for item 4 until that exists.
- A deployment to verify the recordings and permission fixes. Separate
  approval; not assumed by this spec.
- The release verdict remains `NOT_READY`. This spec authorises no rollout.

## Open questions

None blocking. The Plates and Notifications cause is unknown by design — it is
the first task of implementation, not an unanswered design question.
