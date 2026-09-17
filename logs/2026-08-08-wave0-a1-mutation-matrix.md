# Wave 0 / A1 — mutation matrix for media-endpoints-v3 (2026-08-08)

Run against MUTATED COPIES of the built module (`libs/contracts/dist/media-endpoints-v3.js`),
never against a patched source tree. Base green on every row; each guard has at least one
mutation that takes its own check red.

| module                       | truncation refuses | fragment refused | stun non-RFC query refused | stun RFC query accepted | query refused |
| ---------------------------- | ------------------ | ---------------- | -------------------------- | ----------------------- | ------------- |
| base                         | GREEN              | GREEN            | GREEN                      | GREEN                   | GREEN         |
| m1 `state.truncated = true` removed | **RED**     | GREEN            | GREEN                      | GREEN                   | GREEN         |
| m2 `if (truncated)` disabled | **RED**            | GREEN            | GREEN                      | GREEN                   | GREEN         |
| m3 `if (url.hash)` disabled  | GREEN              | **RED**          | GREEN                      | GREEN                   | GREEN         |
| m4 RFC7064 form check disabled | GREEN            | GREEN            | **RED**                    | GREEN                   | GREEN         |
| m5 whole `if (url.search)` block disabled | GREEN | GREEN            | **RED**                    | GREEN                   | **RED**       |

## The defect this closes, measured before the fix

`resolveMediaEnvironment` on a V2 staging package carrying a PRODUCTION MQTT broker:

```
cameras=30  -> {"ok":false,"reason":"mixed environments: production + staging"}
cameras=31  -> {"ok":true,"environment":"staging"}      <-- accepted
cameras=100 -> {"ok":true,"environment":"staging"}      <-- accepted
depth 7     -> {"ok":true,"environment":"staging"}      <-- accepted
```

After: refused at 1, 30, 31, 64, 200 and 1000 cameras, and at depth 40. A clean 200-camera
staging package is still accepted, so the bound does not manufacture refusals.

## Credential-in-endpoint, measured

| shape                | before | after  |
| -------------------- | ------ | ------ |
| userinfo             | refused | refused |
| query string         | **accepted, round-tripped verbatim** | refused |
| fragment             | **accepted, round-tripped verbatim** | refused |
| path segment         | accepted, round-tripped verbatim | **still accepted — disclosed limit, pinned by test** |
| `stun:...?transport=udp` (RFC 7064) | accepted | accepted |

---

## Second review round (codex sol, gpt-5.6-sol, xhigh) — 5 findings, all reproduced, all closed

Every one re-measured here before acting; the boundary in finding 1 differed from the
report (2000 cameras, not 1361) and the finding still stood.

| # | sev | what | measured before | after |
| - | --- | ---- | --------------- | ----- |
| 1 | HIGH | 4096-string bound REFUSED a real 2000-camera package (producer emits ~3 strings per mapped camera). A refusal is a total video outage - TURN is the only public media path. | `2000 cameras -> manifest too large or too deeply nested to verify` | accepted at 200 and 2000; bound now 65536, a DoS bound not a business one |
| 2 | HIGH | The pinned marker COUNT cannot see an equal substitution: take `public nodes` out of one document, add it to another, count stays 4, gate stays green, a document silently leaves the marker. | count pin blind | file-set pin (`markerFiles` / `EXPECTED_MARKER_FILES`) goes red — proven below |
| 3 | MEDIUM | `?transport=` was allowed on `stun:`. RFC 7064 gives STUN no query component at all; only RFC 7065's `turn:` defines it, and V3 declares no `turn:` field. The exception could only ever accept a malformed URI. | `stun:...?transport=udp` parsed | parsed = null; no declared endpoint carries a query |
| 4 | MEDIUM | `> **SUPERSEDED? NO - <date>.**` and `> **CURRENT ARCHITECTURE NOT ADOPTED - <date>.**` both satisfied the prefix-anchored banner regexes. The second skipped marker accounting entirely. | `failed=false` for both | `failed=true, violations=1` for both |
| 5 | LOW | Empty components: WHATWG reports `''` for the query of `host?`, the fragment of `host#`, the username of `//@host`, so truthiness checks passed all three and the value round-tripped. | all three parsed | all three parsed = null; checks moved onto the raw URI |

### Mutation proof for finding 2's fix

```
equal substitution applied.
  gate failed?           false
  COUNT pin sees it?     NO  (counts identical - this is the bypass)
  FILE-SET pin sees it?  YES (assertion goes red)
  before: ... 2026-07-29-cost-fit-program-design.md ...
  after : ... 2026-08-04-connector-direct-webrtc.md ...
```

The GATE is still green under equal substitution — that is not fixed and is not claimed to
be. The gate cannot know which documents *should* match. The test's pinned file set is the
enforcement, and it is now a set rather than a number.
