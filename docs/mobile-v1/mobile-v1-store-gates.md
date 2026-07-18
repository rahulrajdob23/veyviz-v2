# Mobile v1 Store And Distribution Gates

Status: `PENDING` for evidence and `NO_GO` for release.

## Android

Required before release:

- Production-signed artifact with package identity, version code, checksum, and build provenance.
- Galaxy F22 acceptance on that exact signed artifact, plus the approved supported-device matrix.
- Auth, tenant denial, offline, accessibility, crash/ANR, media, push, and export evidence from the signed build.
- Play Console internal-test upload, processing, policy checks, data-safety declaration, content rating, privacy policy, support URL, and reviewer access path.

Current evidence is a development-only/local release APK render proof on Samsung SM-E225F. It is not store-signing or Play Console proof.

## iOS

Required before release:

- macOS/Xcode build, Apple signing, bundle registration, and exact build number.
- Recent iPhone and older supported iPhone or approved simulator evidence.
- VoiceOver, Dynamic Type, privacy manifest, permission-purpose, export-compliance, crash, auth, tenant, media, push, and export evidence.
- TestFlight processing and internal-test acceptance, App Store privacy questionnaire, age/content rating, privacy policy, support URL, account-deletion behavior, and reviewer access path.

Current evidence: no signed iOS artifact, physical iPhone run, TestFlight processing record, or VoiceOver record is supplied. The current worktree is Windows, so these external steps are pending.

## Shared Store Gate

| Gate | Required evidence | Current |
| --- | --- | --- |
| Version ownership | Exact Android version code and iOS build number tied to the release record | `PENDING` |
| Signing | Production signatures and checksums for both platforms | `PENDING` |
| Privacy/legal | Privacy policy, data-safety/privacy questionnaire, legal acceptance, permission purpose strings | `PENDING` |
| Security | Secret scan, dependency/license review, secure storage, backup/screenshot policy, TLS/deep-link review | `PENDING` |
| Functional | Role/tenant, WHEP SD, push, export, offline, and accessibility evidence on signed builds | `BLOCKED` |
| Store console | Play internal test and TestFlight processing/review checks | `PENDING` |
| Rollback | Prior signed app, allowlist removal, flag disable, and recovery evidence | `PENDING` |

Do not put signing credentials, App Store Connect credentials, Play credentials, provider secrets, device tokens, or reviewer passwords in Git or evidence artifacts. Store owners must provide redacted references only.
