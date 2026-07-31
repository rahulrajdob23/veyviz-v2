# Veyviz Mobile v2 — Native Redesign Design Spec

- **Date:** 2026-07-26
- **Branch:** `codex/mobile-brainstorm-v1`
- **Design source:** Claude Design project `Veyviz Mobile v2 Redesign` (`4d868f0e-cf19-42cb-85db-144a86cee5db`)
- **Status:** Approved for planning

## 1. Context

The Claude Design project defines a complete Android-first redesign of the Veyviz mobile
application: a new five-tab information architecture, a new tokenised design system, a fingerprint
unlock flow, and a full screen set built from first principles. Its own instruction is to treat the
current mobile screens as rejected design references.

The design brief was written against an assumed repository shape (`apps/mobile-next`,
`libs/mobile-runtime`) that does not exist. The real shape is:

| Path                        | Contents                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/mobile/src/services/` | ~35k lines of contract-tested non-UI runtime: API client, PKCE auth, session, WHEP, media handoff, LNPR triage, recording export, metadata cache |
| `apps/mobile/src/native/`   | ~23.3k lines of working React Native UI: 24 screens, WebRTC media surfaces, push coordinator, design primitives, dark-only theme                 |
| `apps/mobile/src/stitch/`   | Residual screen-id vocabulary consumed by notification-tap routing and screen-state bindings                                                     |

`apps/mobile/src/services/` is the real equivalent of the brief's `@veyviz/mobile-runtime`.

A premise correction matters here: the app has **no `react-native-webview` dependency**. The
WebView hosting pattern the redesign was meant to replace is already gone, and the current UI is
already native. The actual distance between today's app and the v2 design is therefore not
native-vs-WebView. It is information architecture, visual system, ten absent screens, the entire
biometric flow, and the decomposition of a 5,745-line root component.

## 2. Decisions

### 2.1 Parallel v2 tree behind a build flag

v2 is built as a sibling UI tree under `apps/mobile/src/redesign-v2/`. `apps/mobile/src/native/`
and `apps/mobile/src/services/` are not modified. `App.tsx` selects between v1 and v2 on
`EXPO_PUBLIC_MOBILE_DESIGN_VERSION`, defaulting to v1.

Rationale: this is what the design brief itself prescribes (Section 12). It keeps a working
application installed on the test device throughout a multi-hour build, allows side-by-side
comparison during review, and gives parallel implementation agents disjoint file ownership so they
never contend over the existing root component. The cost is temporary duplication, retired by
deleting `src/native/` at cutover.

### 2.2 Portfolio scope is a single tenant

Mobile sessions are tenant-bound (`session.tenantId`) and tenant isolation is a standing hard rule.
The design's cross-business Portfolio Home would require either a new cross-tenant route or holding
several tenant-bound sessions at once, both of which need backend work and a security review.

v2 therefore scopes Portfolio Home to the sites of the active tenant. The scope selector offers
`All sites / Site`. Changing business goes through the account/workspace switcher, which
re-establishes the session against that tenant. `tenants[]` (`{ tenantId, displayLabel }`) already
supplies human workspace names, satisfying the design's "never show internal IDs" rule.

**Deviation:** Home shows site cards rather than business cards, and the Region layer is omitted
entirely rather than shown empty.

### 2.3 React Navigation

v2 uses `@react-navigation/native` with `native-stack` and `bottom-tabs`.

Rejected: Expo Router, because it claims the application root and the `app/` directory, which is
incompatible with keeping v1 mounted behind a flag. Rejected: a hand-rolled navigator, which is the
pattern that produced the 5,745-line root component and would serialise every implementation agent
onto one file.

React Navigation supplies Android hardware Back, deep links for notification taps, and per-screen
state, all of which are explicit quality gates in the brief.

### 2.4 People watchlist is a matches feed, not a registry

The people watchlist and the vehicle/plate watchlist are separate subsystems and must never be
merged in the UI.

**People watchlist** (`services/watchlist/`) holds registered persons monitored by face match:
name, risk level, similarity threshold, face embeddings, tags, subscribers, alert policy. A match
emits an alert that mobile reads through `/api/mobile/v1/alerts`.

What actually reaches the device is narrower than that server-side record, and narrower than an
earlier draft of this section claimed. `projectedAlertSchema`
(`services/mobile-experience/src/contracts.ts:307-323`) is `.strict()`, so a field absent from it
cannot arrive at all. Since commit `a6403641` (planned in
`docs/superpowers/plans/2026-07-27-veyviz-mobile-v2-watchlist-contract.md`) the row carries exactly
two watchlist fields, both **top-level on the row, not in a payload**: `typeKey` and
`watchlistPersonName`. Watchlist detection is `typeKey === 'watchlist_match'`.

There is no `payload`, no `alertTypeKey`, no `watchlistPersonId`, and deliberately **no
`similarity` and no `similarityThreshold`** — the biometric confidence score does not cross the
boundary, for the privacy reasons recorded in that plan.

**Vehicle/plate watchlist** is LNPR: `/lpr/visits` carrying `watchlistStatus`, plus
`lpr/hits/:id/triage`. Fully available on mobile.

The person _registry_ is not reachable: `api/watchlist` is a web-only gateway controller with no
`/api/mobile/v1/` counterpart. Exposing it would also place face imagery and biometric identifiers
on the device.

v2 therefore ships Watchlist activity as a people-match feed — matched person, risk level from
`severity`, camera and human location, time, evidence still, filterable by person and risk. No
match score, because none is sent. No profile browser and no face gallery. The registry is
recorded below as a missing contract.

A named person on a match feed still warrants a privacy sign-off before release, even without the
score.

## 3. Scope boundaries

In scope: `apps/mobile/src/redesign-v2/`, plus a single flag branch in `apps/mobile/App.tsx`,
dependency additions in `apps/mobile/package.json`, the flag declaration in
`apps/mobile/src/env.d.ts`, the guards under `apps/mobile/tools/`, and v2 render suites under
`apps/mobile/tests/render/v2/`.

Also in scope, and required by revision R8 Steps 3, 5 and 6: `apps/mobile/jest.config.cjs`
(the `@react-navigation` transform whitelist — without it every suite that mounts a navigator
dies on `Unexpected token 'export'`), `apps/mobile/jest.setup.ts` (the gesture-handler jest
setup), `apps/mobile/index.js` (the gesture-handler import) and `apps/mobile/babel.config.js`.
Nothing else outside `redesign-v2/` may be modified.

Out of scope, not to be modified under any circumstance: `apps/web`, `services/`, `libs/`,
`deploy/`, `apps/mobile/src/native/`, `apps/mobile/src/services/`, and all backend, Helm, Terraform,
MediaMTX, signalling and transcoding configuration.

Standing rules that remain fully in force and are not relaxed by this redesign:

- Use only public HTTPS mobile API routes. Never reach databases, storage, internal services,
  camera transports, MediaMTX, RTSP, object refs, or signed URLs directly.
- Tokens live only in device SecureStore or in-memory native state.
- Fail closed when a capability or tenant is disabled.
- Preserve Product-owner authority, permission and resource checks, audit, legal acceptance, media
  privacy, and tenant isolation.
- The transitional native authentication decision of 2026-07-18 is unchanged. Login continues to
  use `/api/mobile/v1/auth/login`, retaining its tenant allowlist, rate limits, audit behaviour and
  both kill switches (`mobileApi.nativeCredentialLoginEnabled`,
  `mobileApi.nativeCredentialClientEnabled`).

Release posture is unchanged: `NO_GO` for deployment and distribution. This work is additive mobile
development only.

## 4. Architecture

```
apps/mobile/
  App.tsx                       flag branch only
  src/
    services/                   unchanged
    native/                     unchanged, still runnable as v1
    redesign-v2/
      design-system/
        tokens.ts theme.ts typography.ts motion.ts components/
      navigation/               RootNavigator, AppTabs, linking
      state/                    useResource, ScopeContext, CapabilityContext
      auth/ home/ live/ alerts/ recordings/ insights/ more/
      fixtures/                 development only, never imported by production paths
```

New dependencies, complete list: `@react-navigation/native`, `@react-navigation/native-stack`,
`@react-navigation/bottom-tabs`, `react-native-screens`, `react-native-gesture-handler`,
`expo-local-authentication`. Installed with `npx expo install`, not `pnpm add`, so the versions
match Expo SDK 54 (revision R8 Step 1).

`@gorhom/bottom-sheet` was in an earlier draft of this list and is **not** a dependency of this
work (revision R8 Step 2). No plan imports it; every sheet is a plain React Native `Modal`. It
would pull in `react-native-reanimated`, which is in neither `package.json` nor `babel.config.js`,
and current majors expect the New Architecture while `app.json` sets `newArchEnabled: false`.

Live playback reuses the existing `nativeLiveGridPlaybackPool` and WebRTC surfaces unchanged.

## 5. Design system

Implements `DESIGN_SYSTEM.md` as TypeScript tokens, with light **and** dark themes. The current v1
theme is dark-only graphite; v2 introduces both.

- Colour: primary `#2E5BFF`, healthy `#0FA968`, warning `#E39A0B`, danger `#E23D42`, intel
  `#7A5AF8`, at a 60/30/10 distribution. Status is never carried by colour alone — every state
  also has an icon and text.
- Spacing: `4 · 8 · 12 · 16 · 24 · 32 · 48 · 64`. 16 gutter, 16–24 card padding, 44×44 minimum tap
  target.
- Radius 16–20 on cards. Soft two-layer shadow token plus a 1px border; no heavy drop shadows.
- Type: Inter, at most four sizes per screen, two weights, values heavier than their labels.
  Tabular numerals on metrics, monospace treatment on plate numbers.
- 26 component families, `AppShell` through `BiometricPromptCard`, all token-driven.

No raw hex may appear in any screen file. A lint rule enforces this so implementation cannot drift.

## 6. Information architecture

Five tabs. Drill-downs push; filters, actions and selection use bottom sheets in the thumb zone.

```
Splash ─┬─ no session ──▶ Discovery ▶ Password ▶ Enrol fingerprint ─┐
        ├─ locked ──────▶ Fingerprint unlock ─(password fallback)───┤
        └─ live session ────────────────────────────────────────────┴─▶ Tabs

Home     ▶ Site overview ▶ Camera detail
Live     ▶ Fullscreen live
Alerts   ▶ Alert detail ▶ Evidence viewer
Insights ▶ Alerts / Cameras / Occupancy ▶ Watchlist activity ▶ Vehicle activity ▶ Visit detail
More     ▶ Recordings ▶ Player · Notifications · Reports · Settings · Help
Sheets   Scope · Filter · Alert actions · Account switcher
```

### Screen backing

| Screen                                         | Route                                                                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Splash / secure bootstrap                      | existing session runtime                                                                              |
| Account discovery                              | `GET auth/config`, `tenants[]`                                                                        |
| Password login                                 | `POST auth/login`                                                                                     |
| Fingerprint enrol / unlock                     | device-local only, no server surface                                                                  |
| Account / workspace switcher                   | `tenants[]`                                                                                           |
| Site / scope setup                             | `GET sites`, `POST preferences/site`                                                                  |
| Portfolio Home                                 | `GET dashboard`, `GET sites`, `GET alerts`, `GET cameras`                                             |
| Site overview                                  | `GET dashboard?siteId`                                                                                |
| Attention centre                               | `GET alerts`, `GET cameras`                                                                           |
| Live grid, fullscreen, camera detail           | `GET live/cameras`, `POST live/preview-tickets`, `POST live/sessions`, WHEP                           |
| Alerts list / detail / evidence / acknowledge  | `GET alerts`, `GET alerts/aggregate`, `GET alerts/:id`, `POST alerts/:id/acknowledge`, media routes   |
| Recordings list and player                     | `GET recordings`, `GET recordings/:id`, media routes                                                  |
| Insights: overview, alerts, cameras, occupancy | `GET analytics?siteId&window`                                                                         |
| Watchlist activity (people)                    | `GET alerts` filtered to `watchlist_match`; person name and score from alert payload                  |
| Vehicle activity and visit detail              | `POST lpr/visits/search`, `GET lpr/visits/:id`, `POST lpr/plates/history`, `POST lpr/hits/:id/triage` |
| Notifications                                  | `GET notifications`, `POST notifications/read`, `read-all`, `resolve`                                 |
| Reports                                        | read-only delivery status via notification `resourceType: 'report-delivery'`                          |
| Settings                                       | `GET/POST preferences`                                                                                |
| Help and support                               | static                                                                                                |

## 7. Data and truthful state

One `useResource` hook over the existing `veyvizPorts`, returning the design's state union:
`loading · ready · empty · partial · stale · offline · denied · unavailable · error`.

The honesty rules are encoded in the hook rather than left to each screen:

- unknown renders as `—`, never `0`;
- a capped list states that it is capped and never presents itself as the total;
- an offscreen live tile is **paused**, never offline;
- a `report-delivery` notification reads _submitted_ until it reads _delivered_;
- a service failure is never rendered as "No data";
- missing diagnostics is never rendered as degraded;
- a raw identifier is never rendered as a name.

`CapabilityContext` removes any section whose backing route is absent or answers `denied`. This is
the mechanism by which Region, "Send a report" and the watchlist registry disappear from the layout
rather than appear as dead controls.

## 8. Authentication and biometric design

Fingerprint is a local unlock. It is not server authentication and introduces no server surface.

- The password is never stored, never logged, never placed in a URL.
- The refresh token is held in `expo-secure-store` under a v2-specific key with
  `requireAuthentication: true`, so the Android keystore itself gates release on biometric
  presentation.
- Enrolment changed, or the protected key unreadable, wipes the key and forces full
  username/password login.
- No biometric hardware, or no enrolled fingerprint, hides the feature entirely rather than
  disabling it.
- Lockout, cancellation or failure falls back to password, always reachable one-handed.
- Disabling fingerprint requires biometric confirmation or password re-authentication.
- `Require unlock after` (Immediately / 1 / 5 / 15 min) is a non-secret preference.
- No biometric data is transmitted to Veyviz.

## 9. Documented missing contracts

Recorded, not implemented, and not worked around with fabricated data:

1. **Region layer** — no business or region entity exists on the mobile API. Scope collapses to
   tenant → site.
2. **Send a report** — `report-delivery` exists only as a notification type. Reports is read-only
   and the send action is hidden.
3. **Watchlist person registry** — `api/watchlist` has no `/api/mobile/v1/` counterpart. Profiles,
   per-profile history and face imagery are unavailable to mobile.

## 10. Testing

Follows the repository's existing two-track pattern; no new test frameworks.

- `*.contract.test.mjs` under `node --test` for logic: the state hook, scope resolution, capability
  gating, and the biometric state machine including every failure branch.
- `jest-expo` render tests under `tests/render/` for screens at 360×800 and at font scale 2.0.
- `pnpm --filter @veyviz/mobile run test:all` must pass before any batch is considered complete.

## 11. Implementation plan

All implementation is performed by Codex at model **Sol**, effort **Extra high**. Every agent is
hard-scoped to `apps/mobile/src/redesign-v2/`, with `apps/web`, `services/`, `libs/`, `deploy/`,
`apps/mobile/src/native/` and `apps/mobile/src/services/` declared off-limits.

| Batch | Agents      | Work                                                                                                  |
| ----- | ----------- | ----------------------------------------------------------------------------------------------------- |
| 0     | 1, serial   | dependencies, flag branch, app shell, tokens and themes, navigation skeleton, `useResource`, contexts |
| 1     | 2, parallel | component library · auth and biometric stack                                                          |
| 2     | 5, parallel | Home · Live · Alerts · Insights · More, one directory each                                            |
| 3     | 1, serial   | responsive, TalkBack and font-scale 2.0 pass; screenshots; documentation                              |

Batch 0 must land before anything else, since every later batch imports from it. Batch 2 carries the
parallelism, and the directory split guarantees no two agents open the same file.

## 12. Success criteria

Adapted from the design brief's quality gates, minus those made unreachable by Section 9:

- No v1 screen design is copied; every screen consumes the v2 design system.
- All five tabs work; scope is preserved across tab changes.
- Home communicates portfolio status within about five seconds.
- Primary actions are reachable one-handed; nothing important sits behind an unnecessary tap.
- No technical identifier is rendered as a normal label.
- The fingerprint flow always has a password fallback; the password is never stored.
- All media states are truthful; unsupported capabilities are absent from the layout.
- Every primary screen works at 360px width; font scale 2.0 causes no overlap or clipping.
- Every icon has an accessible name; Android hardware Back behaves correctly.
- Light and dark themes pass contrast checks.
- On-device verification on the Samsung Galaxy F22 before v2 becomes the default.
