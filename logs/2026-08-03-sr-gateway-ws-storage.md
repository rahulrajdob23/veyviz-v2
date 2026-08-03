# Gateway lease — revocation hash validation, wire validation, dead storage code

Files touched (all inside `services/api-gateway/**`):

- `services/api-gateway/src/ws/realtime-ws.service.ts`
- `services/api-gateway/src/ws/realtime-ws.service.spec.ts`
- `services/api-gateway/src/services/storage.service.ts`

`git diff --stat -- services/api-gateway` → 3 files, +300 / −124. No CRLF inflation
(prettier `--check` clean on all three).

---

## 1. Revocation message validation

### 1a. Hash format

`sidHash` / `jtiHash` were accepted as "any non-empty string". IAM's own contract is
`SHA256_RE = /^sha256:[a-f0-9]{64}$/` (`services/iam/src/domain/live-reader-security-event.ts:43`,
enforced at `:149-152` by `requiredOpaqueHash`).

A well-typed but malformed hash passed the "carries a session identifier" guard, then hashed
against no socket, closed nothing and logged nothing — the revoked operator's websocket stayed
open in silence. That was the last silent path left in this handler.

Added `OPAQUE_HASH_RE` and a `readOpaqueHash(source, field, type)` reader. Absent/empty →
`undefined` (silent, correct). Present but not the contract shape → **warn naming the field**
and treat as absent. Combined with the existing "no session identifier" guard the envelope now
produces two log lines instead of zero.

Note the regex is deliberately lowercase-only, matching IAM: `sha256:AAAA…` is rejected, because
IAM never emits it and accepting it would mean a second hashing convention nobody maintains.

### 1b. `PRINCIPAL_INVALIDATED_EVENT` — the comment was wrong, so I handled it

The old code was `if (type === PRINCIPAL_INVALIDATED_EVENT) return;` justified by
"the socket carries no permission of its own and every request re-resolves authorization".

**An open websocket makes no requests.** It is a pure push channel: `main.ts:296-312` stamps
`tenantId` / `sessionSid` / `ticketScope` / `principalSub` onto the socket at upgrade and nothing
ever re-reads authorization. So nothing re-resolved anything, and the socket kept receiving
everything its scope covers — including cameras the principal had just lost (the event carries
`cameraIds`) — until the ticket expiry timer at `main.ts:322-332` closed it. That window is
bounded (`WS_TICKET_TTL_MS`, default 60 s, clamped to 5 min at `ws-ticket-store.ts:39`), but it is
real and it is an authorization leak, not a no-op.

Now handled: on `authorizationChange !== 'expansion'`, sockets whose `principalSub` hashes to the
event's `principalIdHash` are closed with 4003. The client reconnects and gets a fresh ticket cut
from the reduced permissions. An expansion takes nothing away, so it still closes nothing and
still stays quiet. A malformed/missing `principalIdHash` now warns instead of being silent.

Also refactored the two close loops into one `closeRevokedSockets(tenantId, matches)` — the
principal path needed the identical loop and copying it was the alternative.

## 2. The wire was cast, not validated

`safeParse<T>` did `JSON.parse(value) as T` for all three channels. Redis could hand this handler
`5`, `"x"` or `[…]` and every field read was `undefined` while the type said otherwise; a
non-string `tenantId` reached `target.tenantId.trim()` in `broadcast` and **threw out of the
handler**, taking the whole message with it (caught only by the blanket `.catch` in the subscriber).

`safeParse` now returns `Record<string, unknown> | null`, warning and dropping anything that is not
a plain JSON object. Handlers narrow field by field through three small readers:
`readString` (typeof-checked, trimmed, empty→undefined), `readObject` (rejects arrays and null),
`readOpaqueHash`. The two fictional types `SharedRealtimeEnvelope` and `RevocationEnvelope` are
deleted — they described what we hoped was on the wire, which is exactly the defect.
`ForensicsRealtimeEnvelope` stays: it types what *we* publish, which is a real contract.

One deliberate behaviour tightening: an array `payload` used to satisfy `typeof payload === 'object'`
and be broadcast; it is now dropped.

## 3. Dead storage code — deleted

`StorageService.deleteObject`, `resolveObjectKey`, `objectExists` removed (−52 lines), replaced by
a comment recording why and where the live copies of the same defect are.

**Zero-caller proof, repo-wide (ripgrep, all file types, not just `.ts`):**

- The only consumer of the gateway's `StorageService` is `src/api/media/media.service.ts`, which
  calls `createReadStream` and nothing else (`grep StorageService|storageService\.` over
  `services/api-gateway` → `media.service.ts:17,62,419`, `api-domain.module.ts:91,163,181,241`,
  `api-domain.module.spec.ts:59,113`, and the class declaration itself).
- There is **no** `storage.service.spec.ts` in api-gateway.
- Non-`.ts` sweep (yaml/json/mjs/js/sh/ps1 across the repo, incl. `deploy/`, `.github/`, `tools/`):
  only two hits, neither reachable —
  `tools/security/check-tenant-isolation-source.mjs:1271-1275`, whose `requireContains` target file
  is `services/recordings/src/services/recordings.service.ts`, not api-gateway; and prose in
  `context/CURRENT_TASK.md:278-280` + `docs/handover/CURRENT_CHANGE_IMPACT.md` (which names only the
  alerts and recordings copies).
- All other callers found repo-wide belong to the **other services' own copies** of `StorageService`
  (`recordings`, `alerts`, `reports`, `watchlist`) — different classes, untouched.

`sanitizeObjectKey` import is still used (`uploadDataUrl`, `createReadStream`), so no import churn.

---

## Mutation proof

Baseline, `src/ws/realtime-ws.service.spec.ts` alone: **17 passed / 17**.

| # | Mutation | Result |
|---|----------|--------|
| M1 | `if (!OPAQUE_HASH_RE.test(value))` → `if (false as boolean)` | **4 failed / 13 passed** — exactly the three `sidHash` shape rows and `principalIdHash is malformed` |
| M2 | deleted the `!parsed \|\| typeof !== 'object' \|\| Array.isArray` guard in `safeParse` | **1 failed / 16 passed** — `discards a realtime envelope that is not a JSON object` |
| M3 | principal branch guard → `!== 'mutant'` (i.e. always return, the old behaviour) | **2 failed / 15 passed** — `closes the invalidated principal websockets on an authorization reduction`, `warns and closes nothing when principalIdHash is malformed` |
| M4 | `readString` back to `source[field] as string \| undefined` | **1 failed / 16 passed** — `drops an alert envelope whose tenantId is not a string` |

After restoring all four: **17 passed / 17**.

## Verbatim check output

```
$ npx pnpm@9.12.3 --filter @veyviz/api-gateway build
> nest build
(exit 0, no output)

$ npx pnpm@9.12.3 --filter @veyviz/api-gateway test
Test Suites: 109 passed, 109 total
Tests:       769 passed, 769 total
Snapshots:   0 total
Time:        179.685 s

$ npx eslint --max-warnings=0 src/ws/realtime-ws.service.ts src/ws/realtime-ws.service.spec.ts src/services/storage.service.ts
(exit 0, no issues)

$ npx prettier --check <same three files>
All matched files use Prettier code style!
```

Baseline was 109 suites / 762 tests → now 109 / **769**. +7 tests, no suite added, none deleted.

**One flake, not mine:** the first full run showed `1 failed / 108 passed`, 4 failed tests, all in
`src/i18n/app-i18n.service.spec.ts` — `Exceeded timeout of 5000 ms for a hook` in its `beforeAll`.
Run alone it passes (`PASS (4) FAIL (0)`), and the second full run above is 109/109. Slow-host
contention in a file I did not touch.

---

## Asked, not edited: watchlist attachment `availability`

**The gateway preserves it. It cannot strip it — it never looks at it.**

`services/api-gateway/src/api/watchlist/watchlist.service.ts` is a pure RPC pass-through: every
method is `sendWatchlist(cmd, withInternalToken({...}))` returning a bare generic `TResponse`, with
no DTO, no field selection and no mapping. `watchlist.controller.ts` likewise — all nine handlers
are a single `return this.watchlistService.<x>(...)`, no interceptor, no serializer. The strings
`availability` and `attachment` do not appear anywhere under `src/api/watchlist/`.

The field is authored by the owner at `services/watchlist/src/services/watchlist.service.ts:389`
(`{ ...safeAttachment, url: '', availability: 'unavailable' }`), typed at
`libs/shared/src/types.ts:256` (`availability?: 'unavailable'`), and consumed by the browser at
`apps/web/components/watchlist/watchlist-utils.ts:117,123`. End to end, unmodified.

---

## Deliberately NOT done

- **Did not delete the rest of the gateway's `StorageService`.** `uploadDataUrl`,
  `createSignedUploadUrl`, `buildPublicUrl`, `buildUrl`, `isEnabled` and `inferExt` also have no
  caller — `media.service.ts` uses only `createReadStream`. That is ~120 more dead lines and
  arguably the whole GCS dependency in this pod, but it was outside the three methods named in the
  lease and I did not want to widen the diff under four concurrent agents. **Recommend a follow-up
  lease.**
- **Did not touch the four live copies of the `objectExists` defect** —
  `services/{recordings,alerts,reports,watchlist}/src/services/storage.service.ts` all still read a
  storage transport failure as "the object does not exist". In `recordings` that path is *reachable*
  (`recordings.service.ts:670` → `resolveObjectKey`), so a GCS blip there can silently resolve to the
  wrong object key. **Outside my paths — this is the one finding here that still costs the product
  something.**
- **Did not add a re-authorization check on live websockets.** Closing the socket on a permission
  reduction is the cheap correct answer; making the push path consult permissions per message is a
  design change, not a fix.
- **Did not touch `main.ts`.** The socket lifetime it enforces is what bounds the leak; it is
  correct as written.
