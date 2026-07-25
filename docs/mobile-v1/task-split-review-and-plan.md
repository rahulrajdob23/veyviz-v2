# Review of the Mobile Task Split, and a Plan

Reviewed: `veyviz_mobile_source_grounded_task_split_v1.md`
Reviewed at: commit `7815ca93`, branch `codex/mobile-release-closure-integration-v1`
Date: 2026-07-25

---

## 1. The short version

The task split is a **good document**. It is specific, it names real files, and its
rules ("do not map unknown data to zero", "do not derive a canonical camera ID")
are the right rules. I would not rewrite it.

Three things you should know before anyone works from it:

1. **None of it was done.** The document's stated starting point was commit
   `83c3c919`. Only three commits exist after that: two documentation commits and
   my cleanup from earlier today. `tools/mobile-next/check-shell-boundary.mjs` —
   the enforcement script MOB-001 asks for — does not exist. Treat the whole
   document as not started.

2. **It is sequenced by feature, not by risk.** Twenty tasks across six workers,
   merged in six waves. But only a handful of them actually block the device
   acceptance gate that decides whether you can ship. The rest are quality work
   that can happen after. Working the document in its printed order means the
   release-blocking questions get answered last. Section 5 re-sequences it.

3. **Some of it is already fixed.** At least one defect it describes (alert
   severity totals collapsing when you pick a severity) was fixed before the
   document was written. Anyone starting MOB-011 would spend a day proving there
   is nothing to do.

---

## 2. What I checked, claim by claim

I verified the document's factual claims against the code rather than taking them
on trust. Results:

| Claim                                                              | Verdict                      | Note                                                                      |
| ------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- |
| MOB-004 — filter fields misnamed `cameraId`                        | **True, but scoped wrongly** | Renaming as written breaks Live — see below                               |
| MOB-004 — canonical IDs built by concatenation                     | **False**                    | None in the mobile layer                                                  |
| MOB-004 — display names used as identifiers                        | **False**                    | Guards already prevent it                                                 |
| MOB-009 — Dashboard tiles pass filters the target screens ignore   | **True**                     | Worse than stated, see below                                              |
| MOB-009 — No counter is computed from a shortened list             | **True**                     | Already correct; nothing to do                                            |
| MOB-014 — Analytics sits outside the Dashboard tab                 | **True**                     | Papered over with a fake breadcrumb                                       |
| MOB-014 — Screen shows technical "Source: …" text                  | **True**                     | `analytics/index.tsx:175`                                                 |
| MOB-011 — Filters expand inline; time is typed as a raw ISO string | **True**                     | Both halves                                                               |
| MOB-011 — Severity totals collapse when a severity is selected     | **False — already fixed**    | `filtersForStableSeverityFacets`                                          |
| MOB-016 — Settings has a dead Appearance/Theme row                 | **Partly**                   | It is static text, not a broken button. But no theme system exists at all |
| MOB-016 — Customer text contains developer jargon                  | **Partly**                   | Jargon is real; the document's word list is mostly wrong                  |

Two of these deserve more than a table row.

### MOB-009 is worse than the document says

The document says the Dashboard sends `status`, `attention` and `incident` to
screens that ignore them. Correct. But there is a fourth problem it misses.

The Dashboard sends `status: 'new,ack'` to the Alerts screen. The Alerts screen
does read `status` — it is the one parameter that is wired up. But the Alerts
screen's own vocabulary for status is `open`, `acknowledged`, `resolved`. It has
never heard of `new` or `ack`.

So the one parameter that _is_ connected is connected to the wrong words. Tapping
"Incidents" on the Dashboard doesn't just fail to filter — it may filter to
nothing. Whoever picks up MOB-009 must agree one status vocabulary across the
Dashboard, the Alerts screen and the backend, not just wire up the missing reads.

### MOB-004 is the most dangerous task in the document

MOB-004 says: the UI calls things `cameraResourceId` but the runtime still exposes
`cameraId`, so rename it. Both example defects it cites are real and I confirmed
them (`alertPolicy.ts:43`, `recordings.tsx:57`), plus two more it missed
(`lnprPolicy.ts:75`, `cameraDetailPolicy.ts:147`).

But the framing is wrong in a way that could break Live video, so this task needs
rewriting before anyone starts it.

**`cameraId` has two different meanings in this codebase, and only one of them is
wrong.**

1. **In responses, `cameraId` means the short camera id** — "cam-01", the
   edge-local name, deliberately paired with a separate `resourceId`. This name is
   **correct** and must not be renamed. It is roughly 150 call sites, most of them
   in the Live plane (`nativeLiveGridPlaybackPool.ts`, `mobileWhepSessionRuntime.ts`).
   It is actively guarded on the server: `mobile-experience.service.ts:1709` throws
   if the short id ever equals the canonical id, and `projection.ts:85-88` carries
   the comment _"must never be promoted to the canonical camera resource identity."_

2. **In filters, `cameraId` carries a full canonical resource id.** _This_ is the
   misnamed one. It is about 35–40 call sites across 14 files.

A worker who reads MOB-004 literally and renames every `cameraId` will rename the
Live plane's short-id field and break streaming — while the server-side guard
throws contract errors. The rename must be scoped to filters only.

The good news: **the migration pattern already exists and works.** The recordings
endpoint (`libs/contracts/src/mobile-v1.ts:22-49`) already accepts both field
names, uses a Zod refinement to force them equal, and merges them in the service
at `:350`. Copy that for alerts and LPR. That makes this a mechanical, reversible
change rather than a risky one.

Two of MOB-004's other points came back clean and can be dropped:

- **No canonical id is built by concatenation anywhere in the mobile layer.** Zero
  occurrences. Every string join in `apps/mobile-next` builds a display label, not
  an id. The concatenation the rules warn about lives in Topology
  (`camera.model.ts:231`), which is the legitimate origin of that id.
- **No display name is used as a query identifier.** The opposite guards already
  exist — `cameraDetailPolicy.ts:60-61` actively rejects a payload whose camera
  name equals its id, and `lnprPolicy.ts:114` suppresses names that are really ids.

What MOB-004 _should_ also cover, and does not: **notifications have no human
labels at all.** `MobileNotification.scope` carries `cameraId`, `siteId`, `floorId`
and `zoneId` with no name fields, and
`mobile-notification-inbox.service.ts:273` falls back to rendering the raw camera
id as the human-readable source. That is a direct breach of the document's own
rule 10 ("do not show raw IDs when a configured name exists"). Analytics camera
rows are missing site/floor/zone names too.

### MOB-016's jargon list points at the wrong words

The document lists seven words to hunt for: _authoritative, bounded, contract,
provider, upstream, protected record, could not be represented_. Six of them never
reach a customer — they are function names, error codes and test titles.

The word that actually reaches customers is **"owner"**, which the document does
not list. Real strings currently on screen:

- "The current owner response did not include a camera that can open Live preview."
- "Loading the current owner-backed operational snapshot."
- "OWNER SNAPSHOT: PARTIAL"
- "Open the exact camera or owner-linked alert for this recording."
- "Some protected visits could not be represented safely."
- "Authorizing protected evidence."

"Owner" is internal architecture vocabulary — it means the service that holds the
data. A customer reads it as a person. Fix the word list before running MOB-016 or
the audit will pass while the screens still read like a design document.

---

## 3. Your Live video design: validation

You asked me to validate this:

> 1. Inspect actual WebRTC codec capabilities on the phone.
> 2. Send a signed capability summary with the Mobile session request.
> 3. Compare it with the camera's available stream variants.
> 4. Prefer direct compatible streams: H.265 → H.264 camera substream → shared conversion.
> 5. Create only one converted output per camera.
> 6. Reuse it across all incompatible viewers.
> 7. Enforce distributed one-owner-per-output.
> 8. Return explicit capacity and compatibility failure reasons.

**The design is sound, and seven of the eight points are already built.** This is
the most useful thing I found today. You are not designing this system; you are
finishing it.

### What already exists

| Your point                           | Status                             | Where                                                           |
| ------------------------------------ | ---------------------------------- | --------------------------------------------------------------- |
| 1. Inspect phone capabilities        | Built — **in the legacy app only** | `apps/mobile/src/services/mobileReactNativeWebRtcAdapter.ts`    |
| 2. Send summary with session request | Built, **unsigned**                | Gateway accepts optional `playbackCapabilities`                 |
| 3. Compare with camera variants      | Built                              | `nativePlaybackSelection`, `mobile-live.service.ts:535-593`     |
| 4. Prefer direct over converted      | Built                              | Same function                                                   |
| 5. One converted output per camera   | Built                              | `services/live-transcoder/main.py` — one worker per source path |
| 6. Reuse across viewers              | Built                              | Viewers attach to the shared `sd_h264` path                     |
| 7. Distributed one-owner-per-output  | Built, properly                    | Redis fencing tokens + claim/release + takeover                 |
| 8. Explicit failure reasons          | **Partly**                         | See below                                                       |

Point 7 is the one most people get wrong, and it is done well here: a Redis
compare-and-set with a monotonic fence number, owner heartbeat, claim release on
shutdown, and the worker kills itself if it loses its claim. That is the correct
shape.

### The two changes I would make to your design

**Drop the signing in point 2.** The mobile app holds no secret — AUTH-001 says so
explicitly, and it has to be true, because anything shipped inside an APK can be
extracted. So the app cannot produce a signature the server can trust.

More importantly it does not need to. A codec capability summary is not a
permission claim, it is the phone describing its own limits. If the phone lies
about what it can decode, the only casualty is that phone — it receives a stream
it cannot display. There is no cross-tenant risk and no privilege escalation.
Authorisation is already carried by the session token, which _is_ trusted. Adding
a signature here buys key management, key rotation and a new failure mode in
exchange for nothing.

The one real abuse is a client falsely claiming it _cannot_ decode H.265, to force
expensive conversions. A signature does not prevent that either — a genuinely
signed client can be genuinely incapable. The fix for that is a per-tenant
conversion quota, which belongs in point 8.

Send the summary as a plain field on the already-authenticated request, with a
strict schema and a length cap. That is exactly what the gateway already accepts
today.

**Point 1 needs a decode proof, not a capability query — and the legacy app
already has one.** This is the trap in codec negotiation: what a phone _advertises_
and what it can actually _decode_ are different. Android enumerates its
MediaCodec decoders, and a budget chip like the F22's will happily list an HEVC
decoder that then stalls at 1080p, or fails on a specific profile.

The legacy implementation handles this correctly and it is worth copying exactly:
it opens a throwaway peer connection, generates a real SDP offer, and only keeps
H.265 in the capability summary **if H.265 actually appears in that offer**. That
turns "the phone says it can" into "the WebRTC stack demonstrably negotiated it".

I would add one more layer that does not exist anywhere yet: a **first-frame
watchdog**. If a chosen variant produces no frame within about 10 seconds, tear it
down, record the failure against that device model and codec, and re-request with
that variant excluded. Capability probes can still be wrong; a frame counter
cannot.

### What is missing from your design

**Resolution is not considered, only codec.** The design decides purely on codec
compatibility. But an F22 has a 720x1600 screen. It does not need a 4K main stream
even when it can decode the codec, and on mobile data it actively should not have
one. For a five-camera grid this matters far more than codec choice does.

The selection function should take the target view into account: grid tiles get
the substream always; fullscreen gets the best compatible stream. Today mobile is
hardcoded to SD, which accidentally gets this right — but it means "prefer direct
H.265" only ever applies to the SD variant, which is worth being deliberate about.

**Teardown is unspecified.** Points 5–7 cover starting and owning a shared
conversion. Nothing covers stopping it. Phones do not disconnect politely; they
walk into lifts. If teardown waits for a clean disconnect, conversions leak and
you pay for them forever. It needs a viewer reference count with its own timeout —
viewers heartbeat, the conversion stops N seconds after the last heartbeat.

**Per-tenant capacity ownership.** Conversion is the expensive resource. Right now
the caps are global (2 workers per transcoder pod by default, plus a claim
admission limit). One tenant with many H.265 cameras can consume the pool and
starve everyone else. Your point 8 asks for explicit capacity failures — the
matching control is a per-tenant concurrent-conversion quota, so the failure is
attributable and fair.

**Point 8 needs to split "explicit" two ways.** Failure reasons must be explicit in
telemetry and generic on screen — the task document already says this for codec
choice, and BASELINE-001 already says hide what you cannot do rather than explain
it. But the customer does need to distinguish two behaviours, because one is worth
retrying and one is not:

- _At capacity_ → "Live view is busy, try again shortly" + a retry button.
- _Incompatible_ → "This camera can't be viewed on this device" + **no** retry
  button, because retrying will never work.

Today both surface as the same 503 "compatible stream is still preparing", and the
client maps everything to one retryable error. That is a real gap against point 8.

Also worth fixing: when the claim admission limit is hit, the over-limit camera is
skipped **silently** — no claim, no error, no log at the decision point. The stream
simply never starts and the user waits 15 seconds for a timeout. That is the
hardest class of bug to diagnose in production.

### The actual gap, in one sentence

The gateway and the transcoder already do all of this. **The candidate app is
codec-blind.** It never sends `playbackCapabilities`, so every request falls into
the server's "no client information" branch, which forces the compatibility
conversion for **every H.265 camera** — even when the phone could have decoded it
directly and for free.

Three specific things are missing from `apps/mobile-next`:

1. The `playbackCapabilities` field on the session request (the port type has no
   such field).
2. The capability probe (`libs/mobile-runtime` has no `getCapabilities` call
   anywhere).
3. The Expo config plugin that supplies an H.265-capable native WebRTC runtime.
   `apps/mobile-next` ships stock `react-native-webrtc@124.0.6`, whose bundled
   runtime cannot receive H.265 at all.

The server also returns `codec`, `selectionReason` and `decoderFallback` on every
descriptor, and the candidate client silently discards all three — so today you
cannot tell from the app which path a stream took.

**This is very likely a live problem, not a theoretical one.** The default
transcoder worker cap is 2. KGF has five cameras. If several are H.265, opening
the Live grid asks for more simultaneous conversions than the pool allows, and the
extras fail with a 15-second timeout. That is consistent with the "signals
successfully but receives zero frames" symptom already recorded in
`context/CURRENT_TASK.md`.

### Sequencing advice

Do not put this design on the release path. The device gate needs "frames render,
nothing crashes". MOB-007's stated safe policy — H.264 direct, H.265 through the
existing compatibility conversion — achieves that with **zero** new code, because
that is exactly what the candidate does today by omission.

Port the capability probe as the **first optimisation after** the device gate
passes, when transcoder cost and the 2-worker cap become the constraint. Trying to
land a native WebRTC runtime swap and a device acceptance matrix in the same week
is how both slip.

---

## 4. Problems with the document itself

**MOB-002 and MOBILE-001 contradict each other.** MOB-002 says "Install beside the
legacy app" and "Preview app installs without removing legacy app". MOBILE-001 in
`context/DECISIONS.md`, and your instruction to me, say one Veyviz app on the test
device. I have followed MOBILE-001: the device now carries only the candidate, and
the legacy app is preserved as a rollback file rather than as an installed app.
MOB-002's acceptance text needs correcting or a worker will re-install the legacy
shell to satisfy it.

**MOB-019 assumes tenants you did not give me.** The acceptance matrix is written
around Pukalakkatt and KGF. You supplied KGF and **Sparemate**. This matters more
than it looks — see the blocker in section 6.

**"Test everything twice" is not a plan.** MOB-019 lists roughly 24 journeys for
one tenant and repeats them for a second, all on an unchanged APK. That is a
genuine full day of uninterrupted device work, and any defect found means a
rebuild and a full restart of both passes. Expect to run it more than once and
budget accordingly; do not schedule it as the last afternoon before a deadline.

**No task owns the string audit's outcome.** MOB-016 says "run a full string audit"
but the customer language rules are scattered across MOB-012, MOB-014 and MOB-016.
One person should own one wording list for the whole app, once.

---

## 5. The plan

Ordered by what unblocks the release, not by feature area.

### Wave 0 — Answer the two questions that could invalidate the schedule

Neither is code. Both can be answered in an hour and both can change everything
after them.

- **0a. Confirm Sparemate can sign in at all.** See section 6. If it cannot, the
  two-tenant acceptance matrix cannot run, and no amount of app work fixes it.
- **0b. Record what codec each test camera actually produces**, per MOB-007 step 1.
  If every KGF camera is H.264, the entire Live codec workstream is deferrable and
  Wave 2 shrinks to nothing. If they are H.265, the 2-worker transcode cap is a
  release blocker and must be raised before the device gate, not after.

### Wave 1 — Make the gate runnable

- Build `tools/mobile-next/check-shell-boundary.mjs` (MOB-001). Small script, real
  value: it is what stops the two-shell mess recurring.
- Correct MOB-002's acceptance text to match MOBILE-001 (one app on device).
- Prove login, session restore, logout purge and wrong-tenant fail-closed on the
  device (MOB-003). This is the gate for every other journey.
- MOB-004, **rewritten first** to scope the rename to filter fields only, and to
  follow the both-fields-accepted pattern the recordings endpoint already uses. Add
  the missing human labels on notifications and analytics. Drop its concatenation
  and display-name clauses — both came back clean.

### Wave 2 — Live renders frames

- MOB-005 (correct inventory) and MOB-006 (one lifecycle) as written. The
  instrumentation-only build MOB-006 asks for first is the right instinct — do
  that before changing any recovery logic.
- MOB-007 **reduced to its safe policy only**: H.264 direct, H.265 via the existing
  compatibility path. No native runtime swap yet.

### Wave 3 — The journeys the gate actually walks

- MOB-009, but with the status vocabulary reconciled first, not just the missing
  parameter reads.
- MOB-010, MOB-011 (skipping the already-fixed severity item), MOB-012, MOB-013.
- MOB-013's `recordings_unavailable` root cause investigation is the riskiest item
  here because it may not be a mobile bug at all. Start it early even though it
  merges late.

### Wave 4 — Fit and finish

- MOB-014, MOB-015, MOB-016, MOB-017.
- Run the string audit once, against a corrected word list led by "owner".

### Wave 5 — Gates

- MOB-018, then MOB-019 on a frozen APK.

### After the gate

- Port the codec capability probe and the Expo WebRTC plugin (the rest of MOB-007).
- Add the first-frame watchdog and the negative cache.
- Split capacity vs incompatibility errors; add per-tenant conversion quota.
- Then MOB-020 cutover.

---

## 6. Blockers

**Sparemate is probably not allowed to sign in.** In-app credential sign-in is
gated by `mobileApi.nativeCredentialLoginEnabled`, which is default-off and
allowlisted to `kgf-studio` and `pukalakkatt-builders` (AUTH-001). Sparemate is on
neither list. Unless that has changed in the live deployment, Sparemate sign-in
will fail closed by design — correctly. Confirm the live allowlist before planning
any Sparemate testing. Adding a tenant to it is a deployment change and is not
authorised by any current decision.

**Credentialed device testing could not be automated.** Entering the passwords over
ADB was blocked by a safety control, which agrees with your own written rule
(`context/CURRENT_TASK.md`, MOBILE-001: credentials entered manually on-device,
never through ADB). Sign-in and everything behind it needs either your hands on the
phone or an explicit decision to waive that rule.

**Rotate the supplied passwords regardless of outcome.** They were pasted in
plaintext into a chat transcript. Test-only accounts scoped to these tenants would
avoid repeating that.

---

## 7. Current state, verified

- Candidate APK built from clean tree at `7815ca93`.
  SHA-256 `92AA2AFDC5B993A794EE1D948117D9FC3515E5211221E764CA8DE1E30E53AC68`,
  package `ai.veyviz.mobile.next.preview`, versionName `0.1.0`, versionCode `60`.
  Signed with a **debug certificate** (`fac61745…`) — internal proof only, not a
  distributable artifact.
- Installed on Galaxy F22 `RZ8RB02EZ6B`. Launches clean, no crash, reaches the
  sign-in screen. Screenshots are blocked by `FLAG_SECURE`, which is intended.
- Legacy `ai.veyviz.mobile.v1` removed from the device. Preserved as a rollback
  file at `artifacts/mobile-next/rollback/legacy-ai.veyviz.mobile.v1.apk`
  (SHA-256 `9AE10BE9C035B023688D0BCF0D6E81C68142855FB70B2553A86060297D1B2484`),
  reinstallable with `adb install`. It was signed out, so no session was lost.
- All `mobile-next` gates pass at `7815ca93`: typecheck, contracts, 30 unit tests
  across 10 suites, quality checks, no-release-mocks, Android RC config, build
  provenance.
  </content>
