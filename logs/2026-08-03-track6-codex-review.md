# T6 error-handling cleanup — independent Codex review

Status: COMPLETE.

## Setup
- Reviewer: OpenAI Codex CLI `codex-cli 0.145.0`, model `gpt-5.6-sol` (accepted first try, no fallback
  needed), reasoning effort `xhigh`, `--sandbox read-only`.
- Prompt file, unique to this agent, verified by read-back before launch:
  `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6-review-codex-prompt.txt`
- Raw Codex stdout (verbatim, 1.09 MB): `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6-codex-raw.log`
- Final-answer tail extract: `C:/Users/rahul/.claude/jobs/601c7091/tmp/t6-codex-final-tail.txt`
- Working dir: `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1`
- Subject: the UNCOMMITTED working tree. 39 tracked modifications + 6 untracked new test files.
- Wall time: launched 11:09, final answer 12:51 — roughly 1h40m. Tokens used: 302,880.

## Command run
```
codex exec --sandbox read-only -m gpt-5.6-sol -c model_reasoning_effort="xhigh" "$(cat C:/Users/rahul/.claude/jobs/601c7091/tmp/t6-review-codex-prompt.txt)"
```
Backgrounded past the 10-minute Bash cap.

## What I changed
Nothing. This agent is review-driver only; no source file was edited, no gate was fixed, no
finding below is mine. Everything in the next section is Codex's text.

## What I deliberately left alone and why
- I did not act on any Codex finding. The task was to obtain and report an independent review, and
  acting on it inside the same agent would blur whose judgement produced which edit — the exact
  substitution this run was warned about.
- I did not re-run the failing gates myself. Codex reports its own verification below, including
  what it could not run; presenting my own runs as its evidence would be the same substitution.

## Operational notes worth keeping
- `pgrep` does not exist in this Git Bash. An `until ! pgrep …` wait exited instantly and falsely
  reported "codex finished" at 3 KB of output. Poll the log for the literal `tokens used` line
  instead, or use `tasklist`.
- Codex spent roughly the first 35 minutes reading `context/`, `CLAUDE.md` and
  `.agents/skills/security-architect/SKILL.md` before opening the diff — about 450 KB of the log is
  context ingestion, not review.
- Codex's own verification was limited by the read-only sandbox: Jest cache writes failed with
  `EPERM` and the watchlist Jest binary was unavailable. Only the mobile vehicle-history contract
  suite actually ran (2/2 pass). Its per-file judgements are source reasoning, not test-backed.

---

## Codex verbatim output (final message)

Review verdict: changes required. No deleted files. No genuinely deleted tests. Ten issues found.

## Findings

1. High — cold-start integration failure still becomes healthy zero subscriptions

   services/integration-dispatcher/src/main.mjs:115, main.mjs:173

   Malformed/unavailable subscription data falls back to `cachedSubscriptions`. At cold start that is `[]`; `runOnce` then sets `status.healthy = true`. Result: HTTP 200, `ok:true`, zero subscriptions, zero delivery.

   Revert: no. Amend: require a last-good cache before stale serving; otherwise fail health or throw.

2. High — zone overwrite guard has a camera-switch/load race

   apps/web/components/drawing/VideoCanvasOverlay.tsx:1857, VideoCanvasOverlay.tsx:2662

   `roisLoadFailed` starts false and is not reset to blocked when a camera load begins. During loading, Save/Clear can PUT empty or previous-camera ROIs into the newly selected camera. Added source test checks only that a guard textually precedes PUT; it cannot catch this race.

   Revert: no. Amend: block writes from camera selection until authoritative data or an accepted snapshot finishes loading.

3. High — server still turns corrupt stored polygons into a successful empty list

   services/topology/src/services/polygons.service.ts:162

   `parseRoi` catches corruption and returns `null`; `list()` filters it out. A camera with unreadable stored zones can return `200 []`. The new web guard then marks the load successful and permits whole-list replacement.

   Revert: N/A; missed fallback. Fix: surface corruption or explicit incompleteness. Do not return a confident empty list.

4. High — WHEP creation without `Location` still looks successful

   services/api-gateway/src/api/mobile/mobile-live.service.ts:361

   New code rejects a present-but-untrusted `Location`, but accepts POST `201` with no `Location`. That still returns a created session the phone cannot PATCH or DELETE—the exact defect the change claims to close.

   Revert: no. Amend: require a valid proxied `Location` for successful session-creation responses; allow absence only on methods/statuses such as DELETE 204.

5. High — signing failure now becomes "no watchlist photo"

   services/watchlist/src/services/watchlist.service.ts:377, watchlist.service.ts:392

   Returning the raw bucket URL was unsafe. Replacing it with `url: ''` still converts a signing outage into a valid-looking absence. Backend logging does not tell the user that evidence exists but is unavailable. Added test pins the wrong result shape.

   Revert: yes, as written. Do not restore the raw URL; return explicit unavailable state or fail the read.

6. High — fingerprint timeout setting still silently lies

   apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:98, SettingsScreen.tsx:156, apps/mobile/src/redesign-v2/RedesignV2App.tsx:700

   Read failures silently become `oneMinute`. Write failures are swallowed after the chip changes. UI therefore claims a security timeout was saved while runtime may keep another value. Cleanup edited comments immediately beside both catches but left them intact.

   Revert: N/A; missed fallback. Fix with user-visible failure and state rollback/reload.

7. High — valid JSON can still silently drop a revocation

   services/api-gateway/src/ws/realtime-ws.service.ts:303, realtime-ws.service.ts:305

   Parse failures now log. Semantically malformed envelopes—wrong kind, missing tenant, or missing both SID/JTI—still return silently. A revoked websocket can remain open with no signal.

   Revert: no. Amend: validate and log/reject every malformed revocation envelope.

8. Medium — site lookup failure still produces a confident "today" count

   services/mobile-experience/src/mobile-experience.service.ts:667, mobile-experience.service.ts:696

   `sites(request).catch(() => [])` makes `Promise.allSettled` report fulfillment. Dashboard silently computes "today" using device/UTC fallback and emits no warning. Count can be valid-looking but cover the wrong date window.

   Revert: N/A; missed fallback. Preserve rejection or carry explicit timezone incompleteness.

9. Medium — analytics retry can resurrect during shutdown

   services/analytics/src/services/analytics.service.ts:476

   Retry callback invokes `onModuleInit()` without a destroyed/stopped guard. If shutdown overlaps an in-flight reconnect, `onModuleDestroy()` cannot cancel the already-fired callback; successful connect can restart consumers and intervals during teardown. Added tests cover failure→success, not shutdown overlap.

   Revert: no. Keep retry; add lifecycle guard and dispose any late connection.

10. Medium — two IAM files contain full-file CRLF churn

   services/api-gateway/src/api/iam/iam.controller.ts:1, iam.controller.spec.ts:1

   `git diff --check` fails across both files, reporting carriage returns as trailing whitespace. Real IAM change is about 15 lines; diff shows roughly 1,400 changed lines.

   Revert: yes—line-ending churn only. Retain the 401 behavior and its test using repository LF formatting.

## Deleted tests/files

- Deleted files: none. `git diff --diff-filter=D` empty. No reachability audit required; `mediamtx.yml` untouched.
- Deleted tests: none substantively. Raw diff falsely shows IAM tests removed because of CRLF churn.
- WHEP test was renamed and strengthened; its original untrusted-origin assertion remains covered.
- Six new test files remain untracked. They must be included when committing.

## Behavior changes

These are real behavior changes, not mechanical cleanup:

- `/api/iam/me` missing principal: 200-empty → 401. Keep.
- Forensics subscription lookup failure: shared default processor fallback → retry/dead-letter. Keep; security improvement.
- Invalid WHEP location: successful response → 502. Keep, after closing missing-Location case.
- Analytics Redis boot failure: permanent deafness → retry. Keep, after lifecycle fix.
- Authorization revocation stream: dies after first read failure → retries. Keep.
- Websocket-ticket Redis initialization: permanent failure latch → retry. Keep.
- Notification routing, zone editor, vehicle history, read-all action, Operations Ledger: failures become visible or writes are blocked. Keep, subject to zone race fix.
- Watchlist signing failure: raw URL → empty URL. Reject.
- Hostname scanner: only missing paths skipped; other read errors fail. Keep.

## mTLS security

Cleanup did not touch the implementation or its specs.

Current semantics remain correct:

- Semantic 4xx maps to `UnauthorizedException`; cached positive entry is deleted; no stale serving.
- Transport failures and 5xx map to `ServiceUnavailableException`; stale serving requires a previously verified entry within grace.
- Existing tests cover warm-cache 400/401 refusal with zero stale events and 500 stale serving.

Verification: mobile vehicle-history contract passed 2/2. Jest suites could not run under this read-only sandbox: Jest cache write failed with `EPERM`; watchlist Jest binary is also unavailable.

tokens used
302,880

---

## Gate output (verbatim, from Codex's own run)
Codex could not run the jest suites under `--sandbox read-only`:
- Jest cache write failed with `EPERM`.
- The watchlist Jest binary was unavailable.
- The only suite that ran: mobile vehicle-history contract, **2/2 passed**.
- `git diff --check` **fails** across `services/api-gateway/src/api/iam/iam.controller.ts` and
  `iam.controller.spec.ts`, reporting carriage returns as trailing whitespace (finding 10).

No gate was run by me.
