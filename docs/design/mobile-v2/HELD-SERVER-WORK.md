# Held server and web work — Veyviz Mobile V2

## 2026-08-01 status — re-verified item by item against source at `b5de23a6`

This supersedes the 2026-07-31 table below it. Thirteen commits and roughly 67,000 deleted
lines landed in between (peer-address deletion, pre-v2 mobile retirement, the report-severity
fix, the dashboard/recordings honesty fixes, the lazy-load work), so every row was re-read
against the file on disk rather than carried forward from the previous status.
**An item that could not be verified is recorded as still held, not as fixed.** Line numbers
below are today's.

| #   | Item                                   | Status                                   | Evidence read today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | -------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Business name                          | **FIXED in source**                      | `TENANT_DISCOVERY_CONFIG_JSON` is on the api-gateway-core ConfigMap in both bundles (`runtime-bundle.yaml:957`, `runtime-bundle-cost-cell.yaml:985`) as well as web (`:2006` / `:2052`). Discovery returns the human name (`mobile-auth.service.ts:107`) and logs a warning naming the missing env when it falls back to the realm id (`:498-508`). Reaches the phone only on the held deploy.                                                                                                                                                                                                                                                                                                             |
| 2   | "Time unknown" on alert cards          | **FIXED, one residual still held**       | `projection.ts:138` reads `occurredAt` through `timestampField` (Date, epoch or string). Residual: `operational-telemetry.service.ts:189` reads `state.updatedAt` to decide online/offline and the returned camera object (`:197-219`) carries no timestamp, so Insights still cannot say "as of".                                                                                                                                                                                                                                                                                                                                                                                                         |
| 3   | Plates empty at all-sites scope        | **FIXED and committed**                  | `mobile-experience.service.ts:468-472` — `resolveCameraScope(request, 'analytics.lnpr.read', true)`, with the reason recorded in place. §3 below still says the fix "exists and is uncommitted"; that sentence is false today and is corrected there.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 4   | Plate/vehicle photographs              | **FIXED in source**                      | `mobile-media.controller.ts:111` — `@Get('plates/:visitId/snapshot')`, permission-guarded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 5   | Figures the design draws with no field | **Partly superseded**                    | The wire does carry `byType` and `previousWindow` (`libs/contracts/src/mobile-v1.ts:181,188`). The two stale Insights comments the 2026-07-31 note complained about have since been corrected — `InsightsHomeScreen.tsx:15-16` and `analyticsProjection.ts:279` now say the fields exist and the screen does not read them, so adopting them is app work, not server work. Per-site attention counts and a true all-sites plate count remain genuinely absent. The `totalVisitors` window question raised in §5 is **still unverified**, so it stays open.                                                                                                                                                 |
| 6   | Alert zone/floor names                 | **FIXED in source**                      | `contracts.ts:333,337,340` (and the sibling projections at `:362-367`, `:402-406`, `:441-445`, `:466-470`, `:488-492`), read at `projection.ts:132-137`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 7   | "Send a report"                        | **Closed by decision**                   | F7, 2026-07-30 — mobile reports stay read-only. No code change expected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 8   | Generic notification sentence          | **FIXED in source**                      | `mobile-notification-inbox.service.ts:261,265` titles from the stored `alertType` via `humanAlertLabel` (`:297-308`), which rejects anything that is not a taxonomy key (`:304`) and falls back to the generic sentence. The v1-shell caveat recorded on 2026-07-31 is moot: the v1 shell was deleted (DECISIONS.md MOBILE-003).                                                                                                                                                                                                                                                                                                                                                                           |
| 9   | Preference switches not consulted      | **Closed by decision**                   | F9. The gate is `mobile-push-delivery.service.ts:71` → `mobile-preferences.service.ts:46`; the reasoning for the other three switches is written at `mobile-push-delivery.service.ts:49-55`. §9 below cites `:67` — that line number is stale.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 10  | Push off in production                 | **STILL HELD, and larger than recorded** | `veyviz-product-premium-shared-cost.yaml:88` `pushEnabled: false`, `:91` `pushProviderMode: no-send`, `:95-97` registration off. §10 below cites `:79,86` — stale. Two further blocks found today: neither `EXPO_PUBLIC_MOBILE_PUSH_ENABLED` nor `EXPO_PUBLIC_EAS_PROJECT_ID` is set in any `apps/mobile/eas.json` profile, so every **committed** build profile leaves registration disabled and `registerDeviceForPush.ts:38-39` returns immediately — unless an external build environment or shell supplies both variables, which the committed files cannot rule out; and there is **no notification-tap handler anywhere in `apps/mobile/src`**, so a delivered push cannot open the thing it names. |
| 11  | "Forgot password?"                     | **Closed by decision**                   | F11, admin-only reset. The theme still deliberately omits the link and the test still asserts it (`tools/deploy/keycloak-theme-packaging.test.mjs:41-42`). Honest caveat: F11 is closed _as a decision_ — no code anywhere creates a user or resets a password, so "an admin does it" has no implementation behind it.                                                                                                                                                                                                                                                                                                                                                                                     |
| 12  | Scope memory server-side               | **NOT held — built already, and unused** | Server-side scope memory exists end to end: `mobile-preference.model.ts:13` (`selectedSiteId`), written at `mobile-preferences.service.ts:71`, returned at `:160`, route `POST /preferences/site` (`mobile-read.controller.ts:120`), RPC `preferencesSelectSite` (`mobile-experience.client.ts:284`), client port `veyvizPorts.ts:315,651`. The v2 app never calls it — zero references to `selectSite`/`selectedSiteId` under `apps/mobile/src/redesign-v2/`. This is app adoption work, not a held server decision.                                                                                                                                                                                      |

### Two server-side gaps found during this re-verification, not previously on this register

| Item                                                     | Status                                                | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mobile Reports is tenant-scoped but **not site-scoped**  | **OPEN PRODUCT QUESTION — not a one-line server fix** | A phone user sees every report their principal can read regardless of which site is selected. **Correcting this register's own first draft:** it named `toReportMobileEvent` (`alert-fact-consumer.service.ts:227-243`) setting no `siteId` as though that were the fix. It is one of four pieces, and doing it alone changes nothing anybody sees. (1) The wire contract deliberately scopes a report delivery to its **requester**, not a site — `MobileReportDeliveryNotificationSourceEventSchema` (`libs/contracts/src/mobile-v1.ts:475-493`) is `.strict()` and carries `requesterHash` with no site field at all. (2) The producer sets no `siteId`. (3) The list query accepts no site filter — `MobileV1NotificationListQuerySchema` (`:416-428`) is `.strict()` over `cursor`/`limit`/`unreadOnly` only. (4) `ReportsScreen.tsx` never reads the selected scope (zero `site`/`scope` references). **Decide first whether a report even belongs to a site**: reports are requested by a person and can span sites, so "reports for the selected site" may be the wrong model rather than a missing filter. |
| A failed report email is labelled `critical` on the wire | **STILL HELD**                                        | `alert-fact-consumer.service.ts:240` maps the mail-handoff outcome into `severity`: accepted→`info`, retrying→`warning`, **failed→`critical`**. The phone stopped colouring report rows by severity (commit `d2c73bb2`), so nothing renders red today — but the wire still calls a failed email a critical security event, and the next consumer will believe it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

---

## 2026-07-31 status, re-verified on the merged tree (`codex/web-simplification-v1`)

**Superseded by the 2026-08-01 table above.** Kept for the reasoning. Where the two disagree,
the newer table wins: this one called the two Insights comments stale (they have since been
corrected) and recorded item 12 as held when the server side was already built.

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

~~Separately, `services/mobile-experience/src/projection.ts:257` sets an alert's `occurredAt`
using `stringField(...)`.~~ **Fixed:** `projection.ts:138` now uses `timestampField`, which
accepts a Date or an epoch number as well as a string. (The one remaining `stringField`
`occurredAt` at `:309` is inside `projectLprTimelineEntry`, not the alert.)

The camera "as of" half is **still open**: `operational-telemetry.service.ts:189` reads
`state.updatedAt` and the object returned at `:197-219` carries no timestamp.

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

~~**A fix already exists and is uncommitted** in the working tree.~~ **Corrected 2026-08-01:**
that is no longer true. The fix is committed and in source at
`services/mobile-experience/src/mobile-experience.service.ts:468-472`, with the reason recorded
as a comment beside it.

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

- ~~**Every previous-period figure** ("total · prev 12") and **every delta** ("↓ 18%") — there
  is no previous-window aggregate anywhere on the wire.~~ **Wrong as recorded.** The wire does
  carry `previousWindow` (`libs/contracts/src/mobile-v1.ts:188`). The screen does not read it.
- ~~**The alert type breakdown**~~ is likewise on the wire as `byType`
  (`libs/contracts/src/mobile-v1.ts:181`). Only the **"Top contributor: site · zone"** line is
  genuinely absent — there is no by-location facet.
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
`criticalAlerts` is read by any server code** (`mobile-push-delivery.service.ts:71`, which calls
`allowsCriticalAlert` — implemented at `mobile-preferences.service.ts:46`; the `:67` cited here
before 2026-08-01 is stale).
`systemUpdates`, `lnprHits` and `backgroundPush` are stored faithfully and never consulted —
so even once push works, three of the four switches will not filter anything.

---

## 10. Push is switched off in production

`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:88,91,95-97` disables push at
the coarsest level, so the phone cannot even register itself. (`:79,86` cited here before
2026-08-01 are stale line numbers.)

**Corrected 2026-08-01 — the claim that "the app now does everything up to that point" is
wrong, and there will be no devices on file.** Two app-side blocks sit in front of the deploy:

- `registerDeviceForPush.ts:38-39` requires both `EXPO_PUBLIC_MOBILE_PUSH_ENABLED` and
  `EXPO_PUBLIC_EAS_PROJECT_ID`. Neither is set in any of the three `apps/mobile/eas.json`
  profiles, so registration returns immediately in every build this repository can produce.
- There is **no notification-tap handler anywhere in `apps/mobile/src`**. Even a delivered push
  cannot open the alert it names.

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

The scope choice now survives app restarts, stored on the device. ~~Storing it server-side so
it follows the owner to another phone, or survives a reinstall, is held.~~

**Corrected 2026-08-01: this is not held. It is already built and nothing calls it.** The
server stores the choice (`mobile-preference.model.ts:13`), the route to set it exists
(`POST /preferences/site`, `mobile-read.controller.ts:120`), the RPC exists
(`preferencesSelectSite`, `mobile-experience.client.ts:284`), and a client port is wired
(`veyvizPorts.ts:315,651`). The v2 app has **zero** references to `selectSite` or
`selectedSiteId`. Adopting it is app work, not a product decision waiting on the owner.

---

## Not server work, but still blocking — for completeness

These are the operator items you are already supplying: Play Console account and app entry,
an Android signing key, an Expo account and project, the Apple Developer Program, and FCM/APNs
credentials. Plus one that is neither code nor account:

- **The owner's name is missing from their Keycloak profile.** The greeting cannot be fixed in
  the app — the code to carry a name already exists on both sides, there simply is no name to
  carry. This is a data entry, not a deployment.
