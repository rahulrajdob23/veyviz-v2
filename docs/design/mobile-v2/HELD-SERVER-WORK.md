# Held server and web work — Veyviz Mobile V2

## 2026-07-31 status, re-verified on the merged tree (`codex/web-simplification-v1`)

The mobile-v2 branch merged into the integration branch on 2026-07-31, and most of these
gaps had already been closed there by the cost-and-fit programme's mobile lane. Verified
against source, item by item:

| #   | Item                                   | Status on the merged tree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Business name                          | **FIXED in source.** `TENANT_DISCOVERY_CONFIG_JSON` is now in the api-gateway-core ConfigMap (`runtime-bundle.yaml:957`) and mobile discovery returns the human `displayName` (`mobile-auth.service.ts:107`), warning when the env is absent. The chart validator now asserts the key on the gateway ConfigMap too, matching web. Needs the (held) deploy to reach the phone.                                                                                                                                                                                            |
| 2   | "Time unknown" on alert cards          | **FIXED in source** — `projectAlert` reads `occurredAt` through `timestampField` (Date/epoch/string). The analytics camera "as of" timestamp is still dropped (`operational-telemetry.service.ts:189`) — deferred: additive but touches two strict parse sites.                                                                                                                                                                                                                                                                                                          |
| 3   | Plates empty at all-sites scope        | **FIXED in source** — `lprVisits` resolves registry aliases (`requireRows: true`), regression test in place.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 4   | Plate/vehicle photographs              | **FIXED in source** — `GET /api/mobile/v1/plates/:visitId/snapshot?kind=entry\|exit` (`mobile-media.controller.ts:111`), permission-guarded, wired to projection URLs.                                                                                                                                                                                                                                                                                                                                                                                                   |
| 5   | Figures the design draws with no field | **Partly wrong as recorded:** the alerts aggregate DOES carry `byType` and `previousWindow` on the wire (`mobile-v1.ts:181-195`; produced by `alerts/app.service.ts:1470-1498`). The two Insights comments claiming "no byType facet" are stale — the client can adopt both fields. Per-site attention counts remain genuinely absent.                                                                                                                                                                                                                                   |
| 6   | Alert zone/floor names                 | **FIXED in source** — `projectedAlertSchema` carries `siteName`/`floorName`/`zoneName` and `projectAlert` reads them.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 7   | "Send a report"                        | **DECIDED (F7, 2026-07-30):** mobile reports stay read-only. Closed, not pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 8   | Generic notification sentence          | **FIXED in source 2026-07-31** — `projectNotification` now titles from the stored `alertType` ("Watchlist match alert requires review"), guarded by a taxonomy-key grammar check, and falls back to the generic sentence when the type is absent or malformed. Codex review caveat, verified: the v1 shell stores any successful aggregate and renders a zero total as "0 of 0", so an 'unavailable' aggregate reads as an empty list there — acceptable because no shipping build profile reaches the v1 shell; v2's Insights projection handles non-complete honestly. |
| 9   | Preference switches not consulted      | **DECIDED (F9):** only `criticalAlerts` gates delivery and severity deliberately does not; the other three are documented client-side/no-producer conditions (`mobile-push-delivery.service.ts:49-55`). Closed, not pending.                                                                                                                                                                                                                                                                                                                                             |
| 10  | Push off in production                 | **Still held** — deploy-time enablement plus FCM/APNs credentials from the operator.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 11  | "Forgot password?"                     | **DECIDED (F11):** admin-only password reset. Closed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 12  | Scope memory server-side               | **Still held** — needs a product decision.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Items below are the original 2026-07-29 record, kept for the reasoning.

---

Recorded 2026-07-29. Everything below was deliberately **not done** that session because the
product owner held all changes that would alter the running web product. The mobile app was
changed to behave honestly in each case — it says a thing is unknown rather than inventing it,
and it never prints an internal identifier as a stand-in.

Nothing here is a mobile defect. Each one is a gap the phone cannot close on its own.

---

## 1. The business name — the most visible one

**What the owner sees:** their business is either shown as `kgf-studio` (an internal
identifier) or, since this session, shown as nothing at all. The app now refuses to print the
identifier, so the business name is simply absent on Home, in More, on the sign-in screen, on
the lock screen, and in the business switcher.

**Why:** three separate places all send the identifier where a human name belongs.

| Where                                            | What it sends                                          |
| ------------------------------------------------ | ------------------------------------------------------ |
| `GET /mobile/v1/auth/tenants`                    | `displayLabel` is the tenant slug, not a name          |
| `POST /api/mobile/v1/auth/config`                | `displayLabel` identical to `tenantId` for this tenant |
| `GET /me` (`mobile-experience.service.ts:76-86`) | returns the slug and no human label                    |

The real name **is already configured in production** as "Full Screen Cinemas", but the label
file is only delivered to the website's pod, never to the mobile API's
(`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` — the key is absent, not wrong).

**Knock-on:** a business with no human name is filtered out of the switcher entirely, so
"Switch business" stays hidden for it even when the owner has access.

**Also needed for the design's sign-in screen:** the discovery response returns only
`{ tenantId, displayLabel }`. The design's per-business line ("Owner · 5 businesses") needs a
role and a site count on that payload. Omitted rather than invented.

---

## 2. "Time unknown" on every alert card

**What the owner sees:** an incident with no time on it.

**Why:** `services/analytics/src/services/operational-telemetry.service.ts:190-217` reads a
timestamp to decide whether a camera is online, then drops it before the response.

Separately, `services/mobile-experience/src/projection.ts:257` sets an alert's `occurredAt`
using `stringField(...)`, which only accepts values that are already strings — unlike
`timestampField` used for every other date in the same file, which also accepts a Date or an
epoch number. If the alert row stores its time as a Date, `occurredAt` arrives empty.

The app checked every other field on the wire. There is no other time-like value, and
`acknowledgedAt` is when someone acknowledged it, not when it happened — using that would be a
guess. Camera-fault cards were a genuine client bug and **are** fixed.

---

## 3. Plates is empty for this tenant

**What the owner sees:** "No plates match" while the web app shows plates for the same
business.

**Why — precisely.** The phone sends `POST /api/mobile/v1/lpr/visits/search` with
`{page:1, limit:50, siteId}` and no filters. At the app's real default scope (all sites),
`siteId` is undefined. `mobile-experience.service.ts` `lprVisits()` then resolves
`resolveCameraScope(request, 'analytics.lnpr.read', true)` and returns nothing.

**A fix already exists and is uncommitted** in the working tree:
`services/mobile-experience/src/mobile-experience.service.ts` plus its `.spec.ts`. It is
lintable and ready. It was not committed because it is server work.

---

## 4. Plate and vehicle photographs

**What the owner sees:** a plate entry with no picture, on a screen where the design makes the
picture the primary content.

**Why:** no route anywhere in `mobile-experience` serves LNPR snapshot bytes. The payload
carries only a media `state` and an opaque owner reference. The one case that now works is a
snapshot owned by an alert, reached by reusing the existing approved alert preview endpoint.
Snapshots owned by recordings, or visits with no linked alert, have no route at all.

---

## 5. Figures the design draws that no field carries

All of these are deliberately **left out** of the app rather than approximated:

- **Every previous-period figure** ("total · prev 12") and **every delta** ("↓ 18%") — there
  is no previous-window aggregate anywhere on the wire.
- **The alert type breakdown** and the **"Top contributor: site · zone"** line — the alerts
  section has no `byType` facet and no by-location facet.
- **"N sites need your attention"** — nothing on the wire counts anything per site.
- **A true all-sites plate count** — the analytics endpoint answers for exactly one site and
  its client rejects an empty `siteId`. Summing single-site responses on the phone would be the
  phone computing portfolio truth locally, which the design brief forbids.

**One to verify, not visible from the client:** does `totalVisitors` in the overview section
respect the requested window, or is it a lifetime total? The phone now labels the period
explicitly, so if it is a lifetime sum the label is a _wrong_ number rather than a missing one.

---

## 6. The alert's zone and floor names

**What the owner sees:** an alert that says what happened but not where.

**Why:** `contracts.ts` `projectedAlertSchema` is `.strict()` and lists only
`siteId`/`floorId`/`zoneId`. The owner service already has the human names
(`services/alerts/src/app.service.ts:1067-1070, :1118-1121`).

**The change is additive:** add `zoneName` and `floorName` as optional strings to the schema,
and read them off the row in `projectAlert`. The website reads the same response and is
unaffected.

---

## 7. "Send a report"

**What the owner sees:** a Reports screen that can only read. The design draws a "Send a
report" button.

**Why:** there is no mobile route for the phone to request one — no route under
`services/api-gateway/src/api/mobile`, no report-request schema in `libs/contracts`. A complete
reports service exists behind the gateway; nothing exposes it to the phone.

The app's copy was corrected so it stops promising an action that does not exist. **Your
decision:** add an additive report-request route, or accept that phone-side report requesting
is permanently out of scope and keep Reports read-only.

---

## 8. Every notification says the same sentence

**Why:** the server stores what actually happened and then discards that detail before
sending. Needs the server to retain and forward the specific event detail. Fabricating a more
specific sentence on the phone would be inventing data.

---

## 9. Notification preferences that are stored but never consulted

The four switches now exist on the phone and save correctly. But of the four, **only
`criticalAlerts` is read by any server code** (`mobile-push-delivery.service.ts:67`).
`systemUpdates`, `lnprHits` and `backgroundPush` are stored faithfully and never consulted —
so even once push works, three of the four switches will not filter anything.

---

## 10. Push is switched off in production

`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:79,86` disables push at the
coarsest level, so the phone cannot even register itself. The app now does everything up to
that point, so there will be devices on file the day it is enabled — but not before.

This is separate from the FCM/APNs credentials you are supplying.

---

## 11. "Forgot password?"

There is no password reset flow anywhere in this product. The Keycloak sign-in theme this repo
ships **deliberately removes** the reset link, and a test asserts it stays absent
(`tools/deploy/keycloak-theme-packaging.test.mjs:41-42`).

The phone's link now only renders if a handler is supplied, so it no longer lies. If a reset
flow is ever built, pass a handler into `PasswordLoginScreen` and the link reappears by itself.
Any URL must be derived from `EXPO_PUBLIC_API_BASE_URL`, never hardcoded to a tenant.

---

## 12. The site the owner picks is remembered only on this phone

The scope choice now survives app restarts, stored on the device. Storing it server-side so it
follows the owner to another phone, or survives a reinstall, is held.

---

## Not server work, but still blocking — for completeness

These are the operator items you are already supplying: Play Console account and app entry,
an Android signing key, an Expo account and project, the Apple Developer Program, and FCM/APNs
credentials. Plus one that is neither code nor account:

- **The owner's name is missing from their Keycloak profile.** The greeting cannot be fixed in
  the app — the code to carry a name already exists on both sides, there simply is no name to
  carry. This is a data entry, not a deployment.
