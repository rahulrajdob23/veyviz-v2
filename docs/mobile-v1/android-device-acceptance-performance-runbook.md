# Android Device Acceptance And Performance Evidence Runbook

Status: local evidence collection only. This runbook does not authorize production data changes, backend calls, release distribution, or a `GO` decision.

## Purpose

Use `tools/mobile/android-device-acceptance-evidence.mjs` to collect a small, redacted Android device evidence record. The runner captures package/version/device facts, bounded cold and warm launch timings, a point-in-time memory summary, crash/ANR counts, and optional screenshot metadata.

The runner does not install or uninstall applications, clear app data or logs, change device settings, toggle network state, enter credentials, inject taps, acknowledge alerts, export media, register push devices, or mutate backend/product data. The reported warm value is an immediate process-alive re-entry; Android may reuse the foreground activity and classify it as a hot launch.

## Preconditions

- Use a dedicated approved test device and build.
- Install the APK separately through the approved build/install procedure.
- Enable USB debugging and authorize the workstation manually.
- Close other ADB sessions or pass `--serial` when more than one authorized device is attached.
- Ensure the package under test is `ai.veyviz.mobile.v1`, or pass the approved package with `--package`.
- Do not place credentials, tokens, tenant data, raw plate text, media URLs, bucket/object references, or private file paths in the output directory.

## Focused Test

```powershell
node --test tools/mobile/android-device-acceptance-evidence.test.mjs
```

The tests use a fake ADB executor. They prove serial and secret redaction, parser behavior, crash/ANR windowing, ambiguous-device fail-closed behavior, and the command safety allowlist without touching a device.

## Run

Without a screenshot:

```powershell
node tools/mobile/android-device-acceptance-evidence.mjs --runs 3 --out artifacts/mobile-v1/native-device/run
```

With an operator-approved screenshot streamed directly from the device:

```powershell
node tools/mobile/android-device-acceptance-evidence.mjs --runs 3 --screenshot --out artifacts/mobile-v1/native-device/run
```

When multiple authorized devices are attached:

```powershell
node tools/mobile/android-device-acceptance-evidence.mjs --serial OPERATOR_SELECTED_SERIAL --runs 3 --out artifacts/mobile-v1/native-device/run
```

The raw serial is used only to address ADB during the process. It is replaced in JSON with a deterministic masked alias. Commands and raw logs are not written to the report.

## Safe Device Effects

The only permitted device effects are:

- `am force-stop <package>` before cold launches and after evidence collection.
- `am start -W -n <component>` for bounded launch timing.
- Optional `exec-out screencap -p`, which streams pixels to the workstation without creating a file on the device.

Everything else is read-only: `getprop`, `dumpsys package`, activity resolution, `dumpsys meminfo`, device time, device listing, and a non-clearing logcat read.

Stop immediately if the runner requests an unexpected permission, command, package, or device. Do not extend it with `pm clear`, installs, uninstalls, `settings put`, `svc`, airplane-mode commands, network shaping, input injection, account actions, or `logcat -c`.

## Output

Default files:

- `artifacts/mobile-v1/native-device/run/summary.json`
- `artifacts/mobile-v1/native-device/run/screen.png` only when `--screenshot` is supplied

The JSON intentionally contains no raw serial, raw logcat line, token, URL query, storage reference, or local absolute screenshot path. `LOCAL_EVIDENCE_COLLECTED` means only that the bounded local checks ran and no crash/ANR signal was observed in the measurement window. It is not release approval.

Review these fields:

- `device.serialRedacted` is `true`.
- `app.packageName`, `versionName`, and `versionCode` identify the installed build.
- `launchPerformance` contains each run and median cold/warm times.
- `memory` contains point-in-time PSS/RSS where Android provides them.
- `crashAnr.rawLogIncluded` is `false`.
- `safety` reports every prohibited mutation as `false`.
- `operatorRequired` lists evidence that automation intentionally did not perform.

## Operator-Required Network And Offline Proof

The runner never toggles Wi-Fi, mobile data, VPN, or airplane mode. A named operator must perform the approved offline script manually:

1. Record the build, masked device reference, starting network, and test account reference.
2. Open an approved read-only mobile screen.
3. Disconnect the approved test network manually.
4. Confirm an honest offline/error state appears and no mutation reports false success.
5. Restore the network manually.
6. Confirm recovery does not duplicate requests or actions.
7. Store only redacted observations and approved request/audit references.

Do not perform alert acknowledgement, export, push registration, tenant changes, or other writes as part of this evidence runner.

## Human Acceptance Still Required

- Compare captured screens against the exact Stitch source on the named device.
- Exercise TalkBack, focus order, labels, touch targets, font scaling, orientation, and reduced motion under supervision.
- Run approved authenticated UAT separately with a test tenant and redacted request/audit references.
- Measure sustained CPU, battery, frame/jank, network recovery, media, and backend latency with separately approved tools and environments.
- Prove signed Play release identity and the complete Android device matrix.

Until those gates and the external mobile backend/provider gates pass, the release decision remains `NO_GO`.
