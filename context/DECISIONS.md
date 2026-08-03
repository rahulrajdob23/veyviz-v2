# Decisions

## Current Defaults

- Root `AGENTS.md` is the canonical shared rules file consumed by Codex.
- `AGENTS.human.md` is the human-edited source of truth for stable shared guidance.
- `CLAUDE.md` and `GEMINI.md` stay thin wrappers that import `AGENTS.md`.
- Changing task state lives in `context/`, not in `AGENTS.md`.

## V1 Handoff Scope

- The initial handoff pack is intentionally minimal:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- `PLANS.md`, `SESSION.json`, and helper handoff shell scripts are out of scope for v1.

## Caveman Decisions

- Caveman stays external to the repo for compression.
- The repo commits Caveman session hooks and repo-local Codex auto-start config.
- Caveman auto-start is part of the default repo behavior and can make Codex responses more terse.
- On Windows, this may still require manual `$caveman` activation because Caveman documents Codex hooks as currently disabled there.

## Deployment Defaults To Preserve

- Active greenfield production project: `veyviz-product`
- Production cluster: `veyviz-product-gke-asia-south1`
- Production namespace: `veyviz-product`
- `vevyiz-tenants` is the previous environment and is not a rollout target for
  the current greenfield deployment.
- Production mutations use Cloud Build, Terraform, and Helm only.
- Docker Compose and the historical GCP VM profile are local/legacy mirrors, not production authority.
- `surveillance-demo-490508` and `veyviz-phase-3` are not approved production targets.

## MOBILE-003 - Pre-v2 Mobile Shells Retired (2026-07-31)

- **Status:** Taken and executed. Closes the retirement decision MOBILE-002 left open, and fully supersedes MOBILE-001 (its two-shell coexistence and cutover rules no longer describe anything in the tree).
- **Removed:** `apps/mobile-next/` (the earlier candidate app), `tools/mobile-next/` (its build and gate scripts), `apps/mobile/src/native/` (the v1 shell: `NativeApp.tsx`, its screens, push stack, media coordinator and component library), `apps/mobile/src/stitch/` (the Stitch proof harness runtime), `apps/mobile/assets/stitch-source/` and `assets/stitch-runtime/` (the 18.3 MB of Stitch design upload that only the deleted generator ever read), the 15 top-level v1 render tests under `apps/mobile/tests/render/`, `.github/workflows/mobile-next.yml` and `cloudbuild.mobile-next-ci.yaml`. Roughly 30 MB in all.
- **Retired gate tooling removed with it,** because each one read a file that no longer exists and crashed on sight: `tools/mobile/check-mobile-control-ledger.mjs` (checked the 47 Stitch screens against `docs/mobile-v1/mobile-control-ledger.json`; the root `mobile:test:ledger` script went with it), `check-customer-release-target.mjs` and its test (existed only to keep the two shells' app identities apart — one shell left, no subject), `generate-sanitized-stitch-runtime.mjs` and its accessibility test (generated the deleted `runtimeScreenAssets.generated.ts`), and `import-stitch-assets.mjs` / `import-additional-screens.mjs` / `capture-stitch-bff-population.mjs` (fed only that generator). `apps/mobile/RECOVERY_PROVENANCE.md` pointed at the deleted design evidence and was corrected rather than left lying; the evidence is recoverable from Git history and from the external archive that file names.
- **`apps/mobile/src/redesign-v2/` is the only mobile interface.** `App.tsx` mounts it unconditionally. The `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` flag that used to choose between the shells is deleted outright — the module, its contract test, the `env.d.ts` declaration, all three `eas.json` build profiles and the build-profile assertion that policed them. A flag with one possible answer is a decoy, and a build profile that still set it invited someone to believe it still chose something.
- **`apps/mobile/src/native/` still exists and must not be finished off.** Nine files survive there because v2 video depends on them: `media/NativeLiveVideoSurface.tsx` (the live picture), `media/nativeLiveGridPlaybackPool.ts` (which camera gets a stream), `media/NativeAlertEvidenceVideoSurface.tsx` (alert evidence), `media/NativeRecordingVideoSurface.tsx` (recording playback), plus `components/VeyvizText.tsx`, `components/MaterialIcon.tsx` and `theme.ts` that those four read. Also `App.contract.test.mjs` (the only guard on the recent-apps privacy shield). Deleting the folder wholesale removes all video from the product.

  **Corrected 2026-08-03:** this entry used to list a ninth file, `hooks/useNativeSdPreview.ts`, as "dead, retained only because a v2 render test still mocks its path". That reason had gone stale — the mock was removed at some earlier point, and a search of all 71 files under `tests/render/v2/`, plus `jest.setup.ts` and `jest.config.cjs`, finds no reference to either `useNativeSdPreview` or `native/hooks`. The file was deleted and the `hooks/` folder is now empty, so **eight** files survive here, not nine. Recording the correction rather than silently editing the count: a retention reason that outlives the thing it describes is how dead code becomes permanent.

- **CI:** replaced by `.github/workflows/mobile.yml`, which runs the v2 gates (contract suite + typecheck, render suite, `checkV2Tokens`, `checkV2Contrast`) and keeps the mobile-runtime and backend/web verification blocks unchanged. **Declared coverage loss:** the retired workflow ran a real Android assemble as compile proof; `apps/mobile` has no equivalent candidate builder, so the v2 app is not compile-proven in CI.
- **`libs/mobile-runtime` now has no consumer.** `apps/mobile-next` was its only one. It is still a built, lint-listed workspace package and its CI steps are retained so it does not rot untested. Its fate is a **separate open decision**.
- **Known flake in the v2 render suite, not caused by this retirement.** Two full runs of the same tree were taken here: one green at 572/572, one with a single 15-second timeout in `tests/render/v2/typography.render.test.tsx`. An earlier report named a different test (`auth-controller.render.test.tsx`) failing the same way. Two different tests failing on two different runs of identical code is a slow-host timing flake, not a breakage — and deleting suites reduces contention rather than adding it. It is nonetheless real, and the CI job added here will hit it. Worth a deliberate look at the timeouts on the tests that mount the whole app; it is not this lane's to fix.

## MOBILE-002 - mobile-v2 Is the Product Mobile App (2026-07-31)

- **Status:** Recorded at the Product-Owner-directed merge of `codex/mobile-brainstorm-v1` into `codex/web-simplification-v1`. Supersedes MOBILE-001's designation of `apps/mobile-next` as the candidate.
- **Product app:** the mobile-v2 redesign at `apps/mobile/src/redesign-v2/`. Its gates on the source branch were green (contract 694/694, render 569/569 across 80 suites, typecheck clean). It has not yet rendered live video on a device — do not claim that until a frame is seen.
- **`apps/mobile/src/native/`:** the v1 shell. **Retired and deleted 2026-07-31** — see MOBILE-003 below for what survives inside that folder and why.
- **`apps/mobile-next/`:** left in place from the MOBILE-001 plan. Its retirement was an open Product Owner decision when this was written; that decision was **taken and executed on 2026-07-31** (MOBILE-003).
- **Merge resolution rule applied:** for files changed on both lines, `apps/mobile/**` took the mobile branch's bytes wholesale, because that is exactly what its gate run proved. The web-side native-file line (H265-capable WebRTC runtime, HEVC negotiation, fullscreen live recovery from the cft mobile lane) remains in git history and must be re-evaluated with its own gate run before any of it is re-applied.
- **Fingerprint-as-credential (accepted, deferred):** the owner wants fingerprint to replace username+password at sign-in and to survive sign-out, banking-app style. Today fingerprint only resumes a held session and sign-out destroys the enrolment. Needs a durable device-bound credential, server-side device registration, and a "forget this phone" control. Design intervening auth work so it can carry this; treat "owner had to type a password again" as a product failure. (Recorded on the mobile branch 2026-07-31, commit `3e5a39ef`; deliberately restated here because it was previously only in the task log.)

## MOBILE-001 - Two-Shell Coexistence and Cutover (2026-07-25, fully superseded)

- **Status:** Fully superseded and no longer describes the tree. MOBILE-002 made the mobile-v2 redesign inside `apps/mobile` the product app; MOBILE-003 deleted `apps/mobile-next` and the v1 shell outright on 2026-07-31, so there is no second shell to coexist with, no cutover to gate and nothing to roll back to. Retained for history only — do not implement from this section.
- **`apps/mobile-next`:** the candidate customer application. Active development continues; do not block or interrupt the team working in it.
- **`apps/mobile`:** frozen as reference and rollback. Do not delete it, and do not develop in it. Changes are limited to what is required to keep it building.
- **`libs/mobile-runtime`:** the shared runtime for both shells. It stays shared; do not fork it per shell. The existing forked copies under `apps/mobile/src/services/` are part of the frozen shell and are not the shared authority.
- **Package collision:** the two shells keep distinct identities so neither build can silently overwrite or be mistaken for the other. `apps/mobile` is `ai.veyviz.mobile.v1`; `apps/mobile-next` is `ai.veyviz.mobile.next.preview`. Neither identity may change to match the other, and no build may ship an identity that differs from the `android.package` declared in its own `app.json`. `tools/mobile-next/check-android-rc-config.mjs` enforces the second half by comparing the generated `android/app/build.gradle` applicationId against `app.json` whenever an `android/` tree is present.
- **One app on the test device:** the device under test carries a single Veyviz app at a time, and it is the candidate. The frozen shell is a rollback artifact to reinstall if the candidate fails, not a co-installed app. Distinct identities exist to keep the two builds unambiguous, not to run them side by side.
- **Cutover gate:** cutover requires screen-by-screen and finding-by-finding parity between the two shells, evidenced, not asserted. Parity is a precondition, not a post-cutover cleanup task.
- **Release gate:** cutover additionally requires `apps/mobile-next` to pass the full same-APK Pukalakkatt and KGF device test — one exact committed APK, credentials entered manually on-device, never through ADB.
- **Retirement:** cut over once, then retire the legacy shell. Retirement follows a successful cutover; it does not precede or accompany it.

## AUTH-001 - Release Authentication Architecture (2026-07-25, supersedes the 2026-07-21 decision below)

- **Status:** Approved by the Product Owner. In-app credential sign-in is the canonical and only customer authentication flow.
- **Customer Release Flow:** The customer mobile application collects the operator identifier and password in its own native form and posts them to the API Gateway. It does not hand off to the system browser, and it does not embed a WebView for sign-in.
- **Rationale:** A native application that redirects to a browser to authenticate offers no advantage over the existing PWA at `app.veyviz.com`. In-app sign-in is a primary reason to distribute a native application at all, so it is the customer path rather than an exception to it.
- **Broker Boundary:** The API Gateway remains the only credential broker. The mobile client posts a strict tenant/account/password/device contract to `POST /api/mobile/v1/auth/login` and to no other endpoint.
- **Client Security:** Unchanged. The mobile client holds no client secret. The Keycloak confidential client secret is delivered to the API Gateway from Secret Manager by CSI file mount and never reaches the device.
- **Credential Safety:** Unchanged and mandatory. Passwords are never persisted, never logged, and never placed in a URL or query string. The login screen clears password UI state before awaiting the response.
- **Fail-Closed Requirements:** Unchanged and mandatory. Tenant mismatch fails closed. Independent IP, tenant, tenant-account, and tenant-device rate-limit buckets fail closed. Tokens persist only in encrypted secure storage, with rotation and local logout revocation.
- **Accepted Trade-offs:** This flow cannot support tenant-federated identity providers (corporate Google, Microsoft, or SAML sign-in) and cannot present interactive MFA or step-up challenges through the Keycloak browser UI. Accepting those limits is part of this decision.
- **Compliance Boundary:** This flow is not an ASVS L2 attestation. Do not claim ASVS L2 for the mobile sign-in path in customer or audit material.
- **Retained Option:** The system-browser Authorization Code with PKCE S256 implementation stays in `libs/mobile-runtime` unwired, so a future federated or MFA-required tenant can be served by enabling it rather than rebuilding it. It is not part of the customer path and must not be wired into `apps/mobile-next` without a new decision.
- **Deployment Consequence:** The Gateway control `mobileApi.nativeCredentialLoginEnabled` is default-off and its tenant allowlist is currently limited to `kgf-studio` and `pukalakkatt-builders`. Customer rollout requires enabling it for the customer tenants. That is a deployment change and is not authorized by this decision.
- **Emergency Kill Switch:** Set `mobileApi.nativeCredentialLoginEnabled=false`, or disable the confidential Keycloak client. Sign-in then fails closed for every tenant.

## Superseded - Customer Release Authentication & Direct Grant Exception Decision (2026-07-21)

Superseded on 2026-07-25 by AUTH-001 above. Retained for history; do not implement from this section.

- **Customer Release Flow:** The canonical authentication mechanism for the customer release is **system-browser OIDC Authorization Code Flow with PKCE S256**. The customer build will use this OIDC PKCE flow exclusively.
- **Legacy Credential Broker:** The direct username/password broker is an **internal-only transitional fallback** that is **default-off** and **explicitly excluded from customer builds**.
- **Exception Context:** This internal-only fallback is restricted to compatibility restoration for internal studios, not for customer release distribution, and is not ASVS L2 compliant.
- **Credential Safety:** Credentials used in the legacy broker must never be persisted, logged, or placed in URLs.
- **Client Security:** Mobile client has no client secret. Keycloak client secrets are held exclusively on the API Gateway by CSI file mounts. The public PKCE client remains direct-grant-disabled.
- **Activation Scope:** Active only under explicit override controls (`mobileApi.nativeCredentialLoginEnabled=true`) and restricted to studio testing scopes (`kgf-studio` and `pukalakkatt-builders`).
- **Emergency Kill Switch:** Set `mobileApi.nativeCredentialLoginEnabled=false` or disable the direct grant confidential Keycloak client.

## BASELINE-001 Reassessment - Unsupported Mobile Controls (2026-07-21)

- **Context:** Unsupported features on the mobile client (specifically live snapshots, audio toggle, and video export options) need a clear, consistent UX pattern.
- **Options compared:**
  - **Option A (Hide Controls):** Completely hide the UI elements from screens and video surfaces when the underlying capabilities are unsupported.
  - **Option B (Capability Notices):** Retain the UI elements on screen but show a dialog, warning, or toast stating that the feature is not supported in this version.
- **Selected Choice:** **Option A (Hide Controls)**.
- **Rationale:** Hiding unsupported controls provides a premium feel, prevents clutter, avoids customer frustration of dead controls, and is the standard for high-fidelity native apps. Showing capability notices would distract the user with features they cannot use, cluttering the mobile workspace.
- **Implementation:** Set the target state of the affected controls (`LIVE-FULLSCREEN-SNAPSHOT`, `LIVE-FULLSCREEN-AUDIO`, `LIVE-FULLSCREEN-MORE`, `RECORDING-EXPORT`, `RECORDING-DETAIL-EXPORT`, `EVIDENCE-SAVE-SNAPSHOT`, `EVIDENCE-DOWNLOAD-CLIP`, `EXPORT-START`, `EXPORT-SHARE`) to `hidden` in the component contract ledger. The mobile client will conditionally render these UI elements based on the capabilities object returned from the API Gateway.
