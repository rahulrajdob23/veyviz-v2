# Veyviz Mobile v2

The product mobile interface. It used to be a parallel tree that `App.tsx` chose between
on the `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` flag; the v1 shell was retired on 2026-07-31
(DECISIONS.md MOBILE-003), so `App.tsx` mounts this and only this, and the flag is gone.
What survives of `src/native/` is the four native video surfaces every v2 stream plays
through, not a second interface.

## Running it

```bash
cd apps/mobile && pnpm run android
```

### Building on Windows

The repository path plus pnpm's virtual store produces CMake paths of about 390 characters against
a Windows limit of 260, and the C++ builds of `expo-modules-core` and `react-native-screens` fail
with `CreateProcess error=2`. 933 files were already over the limit. Shortening the store path is
not enough - one pnpm directory name alone is 120 characters.

The app has no workspace dependencies and imports nothing from outside `apps/mobile`, so it builds
from a short path with a flat `node_modules`, which removes those names entirely:

```bash
# One-time
mkdir E:/vz && cd E:/vz && npm install --legacy-peer-deps

# Each build: sync source, then build
#   - copy App.tsx, index.js, the config files, src/ assets/ plugins/ tools/ tests/
#   - do NOT copy metro.config.js; the repo's version is written for the symlinked
#     monorepo and from a standalone path resolves its workspace root to the drive
#     root, making Metro try to watch the whole drive. Use the Expo default there.
cd E:/vz/android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

That location is a build workspace only. The repository stays the source of truth.

## What Batch 1 delivered

Foundation Tasks 1-17 plus revision R0-R8. Not the feature tabs - those are five separate plans.

- Design tokens, light and dark themes, motion, and the supplied brand artwork
- A truthful resource-state layer: `loading, ready, empty, partial, stale, offline,
reauthenticate, denied, unavailable, error`
- Capability resolution from the account's real permissions
- A component kit, and a boundary component that renders each state honestly
- The five-tab registry; each feature plan owns exactly one entry file
- Account discovery, password sign-in, fingerprint enrolment, fingerprint unlock
- A biometric-gated session store and the auth controller that drives it

Every tab currently shows "<Name> is not built yet". That is deliberate. An unbuilt tab must never
imitate an empty data state, or nobody can tell a missing feature from a tenant with no data.

## Rules this code holds to

- **Unknown is never zero.** An unknown count renders a dash, never `0`.
- **401 is not 403.** A timed-out session offers a way back to sign-in; a permission refusal does
  not, because there is nothing to retry.
- **A capped page is never a total.** A list loaded one page deep says so.
- **The fingerprint gate actually gates.** Only a real success unlocks. Cancel, lockout and failure
  fall back to a password. A changed device fingerprint forces full re-authentication rather than
  trusting a stored key.
- **Colour comes only from the theme.** `tools/checkV2Tokens.mjs` fails the build on a raw hex or
  `rgba()`; `tools/checkV2Contrast.mjs` fails it if any pair drops below WCAG AA.

## Missing contracts

Three things the design asks for that no mobile API can currently supply. None are worked around
with invented data.

1. **The people-watchlist registry.** `api/watchlist` is web-only. There is no
   `/api/mobile/v1/` counterpart, and exposing one would put face imagery and biometric identifiers
   on the device. v2 ships watchlist _activity_ - a match feed - not a profile browser.
2. **The biometric match score.** Deliberately withheld. Since `a6403641` an alert row carries
   `typeKey` and `watchlistPersonName` and nothing else about the match; `similarity` and
   `similarityThreshold` never cross the boundary. Cards show person, risk, camera, location, time.
3. **Cross-tenant portfolio.** Mobile sessions are tenant-bound. Home is scoped to the active
   tenant's sites; changing business goes through the workspace switcher.

## Device verification, 2026-07-27

Galaxy F22 (SM-E225F), Android 13, arm64-v8a, 720x1600 at 300dpi (about 384dp wide).

| Step                                           | Result                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| v2 builds and installs                         | PASS                                                                                                          |
| v2 launches and reaches account discovery      | PASS - logo, "Sign in to Veyviz", disabled Continue until input                                               |
| Runtime errors                                 | NONE. The only warning is React Native's Legacy Architecture notice, expected while `newArchEnabled` is false |
| v1 still launches, unchanged, on an unset flag | PASS - the existing "Find your workspace" screen, no errors                                                   |

**Not verified, and why:**

- **Sign-in and everything past it.** Requires real credentials. This project's standing rule is
  that credentials are typed on the device and never injected through ADB, so the fingerprint
  enrolment, unlock, cancel-to-password and switch-account paths are all unproven on hardware.
  They are covered by tests, which is not the same thing.
- **Font scale 2.0.** `adb shell settings put system font_scale 2.0` writes the setting, but no
  running configuration on this Samsung device reports it, and the screen was pixel-identical
  afterwards. So this is untested, not passed - set it through Settings > Display and relaunch to
  check properly.
- **TalkBack.** Needs manual activation.
- **Hardware Back on each screen.** Needs the screens past sign-in.
