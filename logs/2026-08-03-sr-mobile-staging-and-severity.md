# Mobile lane: staging repoint + the three defects that were already fixed

Branch `codex/product-readiness-integration`, HEAD `84aec897`. Tree was clean at start.

## Headline

Of the four assigned fixes, **three were already done at HEAD**. Only the staging repoint (item 1) was real work.

## Item 1 — the phone now points at staging. DONE.

Staging addresses taken from `deploy/config/environments/veyviz-staging.json`
(`hubDomain: staging.veyviz.com`).

Changed:

- `apps/mobile/eas.json` — `development-simulator` and `preview` (both `distribution: internal`)
  now set `EXPO_PUBLIC_API_BASE_URL=https://staging.veyviz.com` and
  `EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS=https://staging.veyviz.com/keycloak/realms`.
- **`production` deliberately left on `https://hub.veyviz.com`.** It is the store-distribution
  profile; repointing it at staging would be exactly the silent swap the lease forbids. Note
  separately that `hub.veyviz.com` was recorded in `CURRENT_TASK.md` as not answering — that is a
  production edge-cutover problem, outside this lane, and it is now the ONLY profile that names it.
- `apps/mobile/app.json` — `staging.veyviz.com` added to iOS `associatedDomains` and as a second
  Android `intentFilters` https data entry, alongside the production host. One binary claims both;
  which server it actually talks to is decided by `EXPO_PUBLIC_API_BASE_URL` at build time.
  Native deep-link registration is static JSON, so making it env-driven would mean converting
  `app.json` to `app.config.js` — not worth it when claiming both hosts costs two lines.
- `apps/mobile/src/redesign-v2/navigation/linking.ts` — new exported `DEEP_LINK_HOSTS`;
  `buildLinkingConfig()` derives its https prefixes from it.

**Root cause, not symptom:** the https host is registered in three independent places (iOS
entitlement, Android intent filter, React Navigation prefixes). Miss one and the OS accepts the tap
and the app then lands nowhere — a dead link that looks like the app ignoring the owner. New test
asserts all three lists are identical, so a fourth environment cannot be half-added.

**ingest-staging.veyviz.com is not a phone concern.** The only occurrence of the word "ingest"
anywhere in `apps/mobile` is a code comment in `state/freshness.ts:62`. Ingest is the mTLS
device/camera edge; nothing in the app addresses it. No change made, none needed.

## Items 2, 3, 4 — already fixed at HEAD, verified by reading the committed files

- **Home no longer blanks on a nameless site list.** `HomeNavigator.tsx:160-169` is
  `hasSomethingToShow(model)` — sites OR attention OR unavailable OR siteCount OR camerasTotal OR
  openAlerts. `isEmpty` at `:303` calls it. The `sites.length === 0` rule is gone, with a comment
  at `:144` explaining why.
- **High and Critical no longer look identical.** `AlertCard.tsx:28-34` `SEVERITY_PRESENTATION`
  gives `critical` -> tone `danger` + `error` glyph, `high` -> tone `dangerHigh` + `priority-high`
  glyph. Glyph and word differ too, which matters because (see next point) the two inks are almost
  the same darkness in the light theme.
- **Palette has the colour.** `tokens.ts` carries `dangerHigh`/`dangerHighSoft` in both themes
  (light `#B54717`/`#FBE6DD`, dark `#E4632B`/`#2F211F`), derived by the same darken-only recipe as
  the other six accents. `StatusPill.tsx:10` `StatusTone` includes `'dangerHigh'`.
  `tools/checkV2Contrast.mjs:27` `STATUSES` includes `'dangerHigh'`, so the gate really checks it.

Last commits touching those files: `fdece27f`, `2cf6923b`, `e60b73ce`. **The lease brief was stale
on items 2-4.** Nothing re-done, nothing re-litigated.

## Watchlist face-photo marker

Nothing to do on the phone. Grep for photo/faceImage/imageUrl/avatar crossed with
watchlist/face/person across `src/redesign-v2` returns zero hits. `AlertCard.tsx:167-178` renders
the match as text only — `Matched: {watchlistPersonName}` — and never a photo or a score. If the
server/web halves add a face-photo marker to the wire, the phone will need a new render site; it
has none today.

## Mutation proof (each mutation applied alone, then reverted)

| Mutation | Result |
| --- | --- |
| Drop `staging.veyviz.com` from `DEEP_LINK_HOSTS` (JS routing only) | `every web address the installed app claims is one it can actually route` FAILS, 6 pass / 1 fail |
| Drop the staging Android `intentFilters` entry only | same test FAILS with `Android intentFilters and the linking prefixes disagree` |
| Point `preview`/`development-simulator` back at `hub.veyviz.com` | `each build profile talks to the environment it says it does` FAILS with `"development-simulator" API address` |
| All reverted | 10 pass / 0 fail |

## Verbatim gate output

```
node --test "src/**/*.contract.test.mjs" "plugins/*.contract.test.mjs" "tools/*.contract.test.mjs"
ℹ tests 592
ℹ pass 592
ℹ fail 0
ℹ skipped 0

node tools/checkV2Tokens.mjs      -> exit=0
node tools/checkV2Contrast.mjs    -> exit=0
node tools/i18n/check-hardcoded-ui-strings.mjs -> exit=0
npx eslint --max-warnings=0 apps/mobile/src/redesign-v2/navigation/linking.ts -> No issues found, exit=0
npx prettier --check (all 5 changed files) -> All files formatted correctly
```

Contract baseline 590 -> **592**, +2 from the two new tests. No test deleted.

`git diff --stat` shows only my 5 files under `apps/mobile/**` plus
`services/topology/src/services/polygons.service.ts`, which is another agent's lane, untouched by me.

## Outside my paths — needs someone else

1. **`production` eas profile still names `hub.veyviz.com`, which was recorded as not answering**
   (name resolves, TLS reset before certificate). Until that edge cutover is proven live there is no
   installable production build. Not a mobile fix.
2. **Universal/App Links will not verify for `staging.veyviz.com`** until that host serves
   `/.well-known/assetlinks.json` (Android, naming package `ai.veyviz.mobile.v1` and the signing
   cert SHA-256) and `/.well-known/apple-app-site-association` (iOS). Web/deploy lane. Without it
   `autoVerify` silently fails and https taps open the browser instead of the app; the `veyviz://`
   scheme still works, and notification taps use that scheme, so notifications are unaffected.
3. **`apps/mobile/tools/live-multi-tenant-smoke.mjs:3`** hardcodes `API_ROOT =
   'https://hub.veyviz.com'`. It is a manual developer smoke script, not shipped in the app, so it
   was left alone — but anyone running it against staging will hit the dead production host.
4. **`mobileApi.nativeCredentialLoginEnabled` and its tenant allowlist** must be enabled for
   whatever tenants exist in staging, or in-app sign-in fails closed on the new host (AUTH-001).
   Gateway/Helm values, not mobile.
5. Contract-test fixtures across `src/services/*.contract.test.mjs` use `https://hub.veyviz.com` as
   an arbitrary base URL. Harmless — they assert URL construction, not environment. Not changed.
