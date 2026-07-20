# Lane 7 Wave-A Evidence and Operator-Input Manifest

Status: `NOT_READY`

Scope: device and release-evidence preparation only. This manifest contains no
credentials, tokens, private media, or secret values.

## Source baseline

- Checkpoint commit: `cc2754d35a0392cf1e25a8a6e5929771370b4f85`
- Integration branch: `codex/mobile-customer-release-stabilization-v1`
- Mobile package identifier: `ai.veyviz.mobile.v1`
- Target release platform: Android
- iOS: unresolved until the operator confirms it remains excluded

## Galaxy F22 baseline

ADB discovery on 2026-07-20 established:

| Evidence                   | Observed value                                                              | Gate state                          |
| -------------------------- | --------------------------------------------------------------------------- | ----------------------------------- |
| ADB authorization          | Device state `device`                                                       | Satisfied                           |
| ADB serial                 | `RZ8RB02EZ6B`                                                               | Satisfied; evidence-only identifier |
| Manufacturer/model         | Samsung `SM-E225F` (Galaxy F22)                                             | Satisfied                           |
| Android version            | Android 13, API 33                                                          | Satisfied                           |
| Build fingerprint          | `samsung/f22ins/f22:13/TP1A.220624.014/E225FXXSCDYE1:user/release-keys`     | Satisfied                           |
| CPU ABI                    | `arm64-v8a, armeabi-v7a, armeabi`                                           | Satisfied                           |
| Physical display           | 720 x 1600 at 300 dpi                                                       | Satisfied                           |
| Installed package          | `ai.veyviz.mobile.v1`                                                       | Satisfied                           |
| Installed version          | `versionName=0.1.0`, `versionCode=1`                                        | Observed only                       |
| Installation source        | `installer=null`                                                            | Sideloaded/unmanaged                |
| Installed-build provenance | No source commit, artifact hash, or full signing-certificate hash available | Unresolved                          |

The installed application is not an accepted release candidate. Its version
metadata cannot currently be correlated with the checkpoint source or an
immutable build artifact.

## Build and release prerequisites

Observed locally:

- Node.js `v25.9.0`.
- pnpm `9.12.3` is available directly; the `corepack` command is unavailable.
- Temurin Java 17 is configured through `JAVA_HOME`.
- Android SDK is configured with Build Tools 34, 35 and 36 and platforms 34
  and 36.
- No generated `apps/mobile/android/gradlew.bat` exists. The declared Expo
  prebuild or EAS build path is required.
- No APK, AAB, JKS, or keystore was found in the worktree.
- The EAS production profile requests store distribution and remote versioning,
  but an approved long-lived release-signing identity/channel has not been
  evidenced.

## Required RC provenance

Before a physical-device result can be accepted as Android RC evidence, one
immutable manifest must bind:

1. exact source commit;
2. clean/declared source state;
3. Android package identifier;
4. version name and monotonically assigned version code;
5. API environment and non-secret runtime configuration identity;
6. APK or AAB SHA-256;
7. complete signing-certificate SHA-256 and approved signing identity;
8. build system, build ID, timestamp, SBOM and provenance reference;
9. installation method and target device serial/model/OS;
10. clean-install or upgrade path used for the result.

Device evidence must additionally identify the journey, tenant and role without
including credentials, tokens, signed URLs, private media, SDP/ICE data, or
other secrets.

## Operator inputs

Secrets must be entered manually through a non-echoing operator channel. They
must not be placed in chat, command arguments, source, logs, screenshots, or
evidence artifacts.

| Input                                                            | Status                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Galaxy F22 with ADB authorization                                | Satisfied                                                               |
| KGF Mobile test identity and role                                | Required                                                                |
| Pukalakkatt Mobile test identity and role                        | Required                                                                |
| Web admin test identity                                          | Required                                                                |
| Web viewer test identity                                         | Required                                                                |
| Approved Watchlist canary person and camera tuple                | Required                                                                |
| Safe Alert containing a snapshot                                 | Required                                                                |
| Safe Alert containing a clip, where available                    | Required                                                                |
| Approval for a controlled production Watchlist canary            | Required later; not implied by this manifest                            |
| Separate approval to apply reconciliation                        | Required later; read-only reconciliation does not grant apply authority |
| Approved Android long-lived release-signing channel and identity | Required                                                                |
| Confirmation that iOS remains excluded                           | Required                                                                |

## Focused RC harness gaps

- No immutable source-to-binary RC manifest exists yet.
- No approved release signing channel is evidenced.
- No clean-install or upgrade candidate exists.
- No non-echoing operator credential procedure is recorded.
- Live stop-reason timelines, Watchlist projection correlation, Alert media
  proof, and tenant-negative evidence need bounded journey-specific capture.
- A redacted evidence directory, naming convention and index must be agreed
  before capture.
- Installed package/version/signing identity needs an automated provenance
  comparison against the candidate manifest.

## Explicit activity boundary

This Wave-A preparation did not:

- install, update, launch, stop, clear, or otherwise mutate the device app;
- enter or extract credentials;
- capture screenshots or private user data;
- build an Android artifact;
- run broad or focused product tests;
- edit Helm, Terraform, generated runtime bundles, or release values;
- deploy or mutate any non-production or production environment.

Production authorization is not granted by this document. A controlled
production candidate remains gated on the execution pack's pre-production
checkback and explicit authorization.
