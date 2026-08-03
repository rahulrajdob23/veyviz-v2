# Findings 4 and 7 — api-gateway

Both hold. Both fixed. Neither fix is the blanket version Codex's wording would have produced.

## FINDING 4 (WHEP Location) — HOLDS, fixed

`services/api-gateway/src/api/mobile/mobile-live.service.ts:361-390`

Codex is right. The track-6 change only guarded `rawLocation && !location` — an upstream that
answers the session-creating POST with **201 and no Location header at all** still returned 201
to the phone with `location: undefined`. That is exactly the defect the change claimed to close:
a session the phone believes exists, with no address to PATCH ICE onto and no address to DELETE.

The previous author's caution was also right, and a blanket throw would have been a new bug.
WHEP only requires a Location on the verb that CREATES the session. PATCH (trickle ICE / ICE
restart) and DELETE answer 204 with no Location, legitimately. So the new guard is scoped to
POST **and** to a successful upstream status — an upstream 404/409 passes through with its own
status, not a masking 502.

```ts
if (request.method === 'POST' && upstream.ok && !location) {
  throw new BadGatewayException(
    'mobile WHEP upstream created a session without a location',
  );
}
```

Tests added to `mobile-live.service.spec.ts`:
- `fails a created WHEP session that carries no location at all` — the defect.
- `leaves a PATCH and a failed POST alone when they carry no location` — the over-reach guard.

## FINDING 7 (silent revocation drop) — HOLDS, AND IS WORSE THAN REPORTED

`services/api-gateway/src/ws/realtime-ws.service.ts:298-325` (before the fix)

Codex found the silent semantic drop. Reading the publisher turns it into something bigger:

**The websocket revocation path has never worked at all, in any deployment.**

The handler required `event.kind === 'revocation'` with raw `sid`/`jti`. The only thing that
publishes on that channel is `SessionRevocationsService.publishAccelerationHint`
(`services/iam/src/domain/session-revocations.service.ts:224-235`), and it publishes a
`LiveReaderSecurityEvent` — keyed by **`type`**, carrying session identifiers only as
**`sidHash`/`jtiHash`** sha256 digests, never a raw id. `kind: 'revocation'` is a string that
exists nowhere in the repo except this file's own type declaration and its own comparison
(verified: repo-wide grep for `'revocation'` as a published value returns only those two lines;
repo-wide grep for `iam:revocations` / `IAM_REVOCATION_CHANNEL` returns only the IAM publisher,
this subscriber, and `.env.vm.example:488`).

So every real revocation hit `kind !== 'revocation'` and returned in silence. Revoking an
operator's session has never closed their live websocket, and nothing anywhere said so.

Fix: understand the envelope that is actually published, and log every envelope that cannot be
acted on.

- `iam.live-reader.session-revoked.v1` → close clients whose sha256 of `sessionSid`/`sessionJti`
  matches `sidHash`/`jtiHash`. Hash helper mirrors `opaqueSecurityHash` in
  `services/iam/src/domain/live-reader-security-event.ts:118`, named in a comment on both sides
  of the contract.
- `iam.live-reader.tenant-sessions-revoked.v1` → close every socket in that tenant.
- `iam.live-reader.principal-authorization-invalidated.v1` → close nothing, **silently**, on
  purpose: it is a permission reduction, the socket carries no permission of its own, and every
  request re-resolves authorization. Warning on it would be per-event noise. Stated in a comment.
- Legacy raw `kind: 'revocation'` + `sid`/`jti` still accepted, so a mixed-version rollout cannot
  reopen the hole from the other direction.
- Missing `tenantId`, missing every session identifier, or an unhandled `type` → `logger.warn`
  naming the type and saying no websocket was closed.

Tests added to `realtime-ws.service.spec.ts` (the file had **zero** coverage of
`handleRevocationEvent` before): hashed session-revoked closes only the revoked socket and
crosses neither session nor tenant; tenant-sessions-revoked closes the whole tenant and nothing
outside it; three unactionable envelopes warn three times and close nothing; principal
invalidation closes nothing and warns nothing.

### Not fixed here — for the owner / another lane

- Whether the ws `sessionSid` (the OIDC `sid` claim consumed from the ws ticket,
  `main.ts:267,:308`) is byte-identical to the `sid` IAM hashes at
  `session-revocations.service.ts:189` cannot be proven from source alone. If they differ, the
  hash comparison will still not match — but the path is no longer silent: it closes nothing and
  logs nothing today, and after this change a live revocation that fails to match leaves the
  socket open with the same silence. **A live check is the only way to settle it.** Worth one
  capture: revoke a session while a websocket is open and confirm close code 4003.
- `opaqueSecurityHash` is duplicated across two services with no shared constant. It belongs in
  `libs/shared` alongside the event type names, which are also copied here as string literals.
  Outside my paths.

## Checks (verbatim)

```
npx pnpm@9.12.3 --filter @veyviz/api-gateway build
> nest build
(no errors)

npx pnpm@9.12.3 --filter @veyviz/api-gateway test
Test Suites: 109 passed, 109 total
Tests:       762 passed, 762 total
Time:        159.68 s
```

Baseline was 109 suites / 756 tests. 762 = 756 + 6 new tests (2 WHEP, 4 revocation). No suite lost.

```
npx prettier --write <4 changed files>   -> All files formatted correctly
npx eslint --max-warnings=0 <4 changed files> -> No issues found
```

## Mutation proof

**WHEP, mutation A** — disable the new throw (`if (false && request.method === 'POST' ...)`):
```
● MobileLiveService › fails a created WHEP session that carries no location at all
Tests: 1 failed, 20 passed, 21 total
```

**WHEP, mutation B** — the blanket version Codex's wording implies (`if (!location)`):
```
● MobileLiveService › leaves a PATCH and a failed POST alone when they carry no location
● MobileLiveService › returns a WHEP response unchanged when the upstream sends no location
Tests: 2 failed, 19 passed, 21 total
```

**Revocation** — restore the old bail (`if (event.kind !== 'revocation') return;`):
```
● RealtimeWsService › closes the revoked session websocket from a hashed IAM revocation event
● RealtimeWsService › closes every websocket in the tenant when all its sessions are revoked
● RealtimeWsService › warns rather than silently dropping a revocation it cannot act on
Tests: 3 failed, 7 passed, 10 total
```
(The fourth new test — principal invalidation closes nothing, silently — correctly still passes
under the mutation, because the old code also did nothing. It guards against over-reach, not the
fix.)

Restored after each mutation; both spec files re-run green (31/31).

## Files changed (all inside services/api-gateway/**)

- `services/api-gateway/src/api/mobile/mobile-live.service.ts`
- `services/api-gateway/src/api/mobile/mobile-live.service.spec.ts`
- `services/api-gateway/src/ws/realtime-ws.service.ts`
- `services/api-gateway/src/ws/realtime-ws.service.spec.ts`

Not committed.
