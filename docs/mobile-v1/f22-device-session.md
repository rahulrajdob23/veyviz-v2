# Galaxy F22 device session — run sheet

For whoever is driving the phone, in hand or over ADB.

**Credential entry over ADB is permitted on this device.** The Product Owner
authorised it on 2026-07-25 so the tenant passes are not gated on a human being
present. It applies to this internal proof device only, with test accounts whose
passwords are rotated after the session. It is not a change to how customer
credentials are handled, and nothing here relaxes the standing rules: passwords
are still never written to a file, a commit, a log, a URL or a query string.
`adb shell input text` is the entry method — the value lives in one process
argument and is gone when the command returns.

**Build under test**

|                           |                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| Package                   | `ai.veyviz.mobile.next.preview`                                                                  |
| Git SHA                   | `7815ca93dbdad7388d438613470c4fc08646760a`                                                       |
| versionName / versionCode | `0.1.0` / `60`                                                                                   |
| APK SHA-256               | `92AA2AFDC5B993A794EE1D948117D9FC3515E5211221E764CA8DE1E30E53AC68`                               |
| Signing cert SHA-256      | `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (debug — internal proof only) |
| Already installed on      | `RZ8RB02EZ6B` (SM-E225F, Android 13)                                                             |

Do not rebuild between tenant passes. If anything forces a rebuild, both passes
restart.

---

## Before you start — two things to confirm

**1. Is in-app sign-in switched on for the tenants you want to test?**
**Answered — yes, for KGF and Sparemate both.** The production values file
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` sets
`mobileApi.nativeCredentialLoginEnabled: true` and lists
`nativeCredentialLoginAllowedTenants: [kgf-studio, pukalakkatt-builders,
sparemate]`, with `sparemate` also present in `mobileApi.allowedTenants`. An
earlier note in this repo said the allowlist was limited to `kgf-studio` and
`pukalakkatt-builders`; that is stale. The two-tenant matrix is viable.

This reflects committed source. If sign-in still fails for a tenant, the live
release has drifted from the values file — check the running config before
assuming an app defect.

**2. What codec does each camera actually produce?**
This decides whether Live is cheap or expensive, and it is the one number that
changes the plan. Check `streamCapabilities.sd.codec` for each test camera. If
several KGF cameras are H.265, expect the Live grid to fail on some tiles —
see "If Live tiles hang" below.

---

## Useful commands

Screenshots work. An earlier note here said `FLAG_SECURE` blocks them; that was
never tested and is wrong — `adb exec-out screencap -p` returns a normal PNG of
these screens. Use it, because pixels settle arguments that text cannot.

Two cautions. Do not capture a screen with a password on it. And prefer the
native view tree over `uiautomator` for layout questions: `uiautomator` reports
anything outside the visible window as `bounds="[0,0][0,0]"`, which reads as
"zero size" when it actually means "off screen" — that ambiguity cost a day on
the tab bar defect. The native tree gives real geometry and real class names.

```bash
# A picture of the current screen
adb exec-out screencap -p > shot.png

# Real layout geometry and class names (coordinates are relative to the parent)
adb shell dumpsys activity top | sed -n '/ACTIVITY ai.veyviz.mobile.next.preview/,$p'

# What is on screen right now (text only, no pixels)
adb shell uiautomator dump /sdcard/ui.xml && adb shell cat /sdcard/ui.xml \
  | grep -oE 'text="[^"]+"' | sed 's/text=//'

# Watch for crashes while you tap
adb logcat -c && adb logcat | grep -iE "FATAL|AndroidRuntime|ReactNativeJS"

# Cold start timing
adb shell am force-stop ai.veyviz.mobile.next.preview
adb shell am start -W -n ai.veyviz.mobile.next.preview/.MainActivity

# Reinstall the legacy app if you need to fall back
adb install artifacts/mobile-next/rollback/legacy-ai.veyviz.mobile.v1.apk
```

---

## Pass 1 — first tenant

Type the password on the phone, or send it with `adb shell input text` (see the
note at the top of this sheet).

**Sign in and session**

- [ ] Sign in succeeds
- [ ] Correct tenant and site land after sign-in
- [ ] Force-stop and reopen — session restores, same tenant and site
- [ ] Turn Wi-Fi and data off, open the app — shows a truthful offline state, not
      zeros and not a blank screen
- [ ] Sign out — returns to account selection

**Live** (the part most likely to fail)

- [ ] Live tab lists the cameras this tenant is authorised for, and no others
- [ ] Camera names shown, not raw IDs
- [ ] Tap a tile — fullscreen opens, first frame within 15 seconds
- [ ] Hardware Back returns to where you came from
- [ ] Home then reopen, ten times — video recovers every time
- [ ] Lock then unlock, five times
- [ ] Recents then return, five times
- [ ] Wi-Fi off then on — video recovers
- [ ] Leave it playing 30 minutes — no stall, no crash

**Everything else**

- [ ] Dashboard tiles are tappable, and the destination is visibly filtered
      (expect this to fail — see MOB-009 in the review)
- [ ] Camera detail — a working camera with missing firmware must **not** read
      as degraded
- [ ] Alert list thumbnail loads for a real alert
- [ ] Alert detail still image loads
- [ ] Alert clip plays
- [ ] Related recording opens the right recording
- [ ] Recording plays
- [ ] Analytics opens; note whether the bottom tab bar disappears
- [ ] LNPR list and a visit detail open
- [ ] Notifications list, mark read, deep link
- [ ] Settings shows the right account and version

**Sign out and purge**

- [ ] After sign-out, alert images and clips are gone, not just hidden

---

## Pass 2 — second tenant, same APK

Repeat the whole of Pass 1. Additionally:

- [ ] Camera count matches what this tenant is authorised for
- [ ] Scroll the grid so tiles go off screen and come back — they resume
- [ ] Off-screen tiles report as _paused_, never as degraded or offline

---

## Pass 3 — tenant isolation

Signed in as tenant A, try to reach tenant B's camera, live session, alert,
still, clip, recording, LNPR visit and notification.

- [ ] Every one fails
- [ ] None of the failures reveals that the resource exists — "not found" and
      "not allowed" must be indistinguishable

---

## If Live tiles hang

Most likely cause, and it is a known gap rather than a mystery: the candidate app
does not tell the server what video it can decode, so the server converts every
H.265 camera. The default conversion pool is **2 workers**. A five-camera grid
with several H.265 sources asks for more than that, and the extras time out after
about 15 seconds.

To confirm rather than guess:

- Check whether the failing cameras are the H.265 ones.
- Look for `live_transcoder_worker_start_deferred` with `reason=transcode_capacity`
  in the transcoder logs.
- Look for a 503 "compatible stream is still preparing" from the gateway.

If that is what you see, it is a capacity setting, not an app bug. Raising the
worker cap unblocks the device gate; porting the codec probe from the legacy app
is the real fix and belongs after the gate.

---

## Verdict

Record exactly one:

```
MOBILE_DEVICE_GATE_PASSED
```

```
MOBILE_DEVICE_GATE_FAILED — <which journey, what happened, what you saw>
```

</content>
