# iOS And Store Readiness

Status: `NO_GO`. iOS and store behavior are unproven; Android evidence is limited to a debug APK installed and launched on Samsung SM-E225F / Android 13.

## Scope

This slice adds mobile-only Expo/EAS configuration. Source configuration and local static contracts
do not prove an iOS build, physical iPhone behavior, production signing, TestFlight/Play processing,
or store acceptance. It does not create credentials or submit a binary.

## Build Profiles

`apps/mobile/eas.json` defines:

- `development-simulator`: internal development-client build for an iOS Simulator.
- `preview`: internally distributed device build for approved testers.
- `production`: store-distributed build with automatic developer build-number increments.

EAS is the source of truth for `ios.buildNumber` and `android.versionCode`. Production builds use
`autoIncrement: true`; no signing material or App Store Connect credentials are stored in Git.
Before the first store build, an operator must initialize or verify the remote version with
`eas build:version:set --platform ios --profile production`.

## Privacy Manifest

`apps/mobile/plugins/withIosPrivacyManifest.js` aggregates only required-reason APIs evidenced by
the current native dependencies:

| API category | Evidence in the current mobile dependency set |
| --- | --- |
| File timestamp | React Native, AsyncStorage, and Expo FileSystem privacy manifests |
| Disk space | Expo FileSystem privacy manifest |
| User defaults | React Native privacy manifest |
| System boot time | React Native privacy manifest |

The manifest declares no tracking domains and no collected-data entries. This is not a substitute
for the App Store Connect privacy questionnaire. The questionnaire must be completed from the
production data flow, including account identifiers, device registration, alert/LNPR activity,
diagnostics, and any future analytics or crash provider.

## Export Compliance

The plugin writes `ITSAppUsesNonExemptEncryption`. It defaults to `false` because the current app
uses operating-system and standard transport encryption rather than custom or non-exempt
cryptography. Every EAS profile sets the non-public build variable
`VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION=false` explicitly. If the cryptography boundary changes,
legal/security review must decide the new value; only exact lowercase `true` or `false` is accepted.

## Current Source Wiring

`apps/mobile/app.json` already activates `./plugins/withIosPrivacyManifest`, and focused local
contract coverage exists. This is source presence only. The generated iOS target, manifest merge,
signing behavior, and App Store Connect interpretation still require the macOS/build/store gates
below.

## Gates

Run the focused static contract:

```text
node --test apps/mobile/plugins/withIosPrivacyManifest.contract.test.mjs
```

Run on macOS against the exact release candidate:

```text
pnpm --filter @veyviz/mobile exec expo prebuild --platform ios --clean
pnpm --filter @veyviz/mobile exec expo config --type introspect
eas build --platform ios --profile development-simulator
eas build --platform ios --profile preview
eas build --platform ios --profile production
```

Inspect the generated app target for `PrivacyInfo.xcprivacy` and
`ITSAppUsesNonExemptEncryption`, then upload the production archive to TestFlight. A release remains
`NO_GO` until signing, a physical iPhone run, login, media, accessibility, privacy questionnaire,
TestFlight processing, and rollback evidence pass. Push cannot satisfy its iOS gate until the
separate end-to-end push implementation exists and FCM/APNs delivery is proven. Android also
remains store-unproven until a production-signed candidate and Play Console evidence pass.
