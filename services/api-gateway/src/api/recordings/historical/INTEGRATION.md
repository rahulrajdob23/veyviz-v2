# Historical recorder integration requests — REC-20 / REC-21 / CON-01

These new files implement a browser-safe protocol, Recordings-owned durable lifecycle/store and Gateway translators. They are not registered or activated by this worker. No installed connector, real historical frame, TURN route or device resource proof is claimed. Run application checks only in Cloud Build.

## Exact connector source custody

- Checkout `E:/Quadbridge/Veyviz/connector`, origin `https://github.com/accumenbridge/connector_linux_bundle.git`.
- Branch `codex/h264-packetization-mode1`, HEAD `d181687b6277720b4eef8ece08acde0be97bb0a7`.
- Working tree heavily dirty, including newer Live routed viewer code, packaging and source/tests. No existing files were changed here. No AGENTS.md at root, `src`, `src/connector_enterprise` or `docs`.
- Current dirty `src/connector_enterprise/viewer_peer.py` SHA-256 `97f6385cbc38730d4c14b99474a3515209091dfaf418b16db17fb9f218499887`; `session_budget.py` `b3c20c9ba98c71795cc4e9122e3a3614ee40c5c28dfaf48c78b2079ca8529a5a`.
- Current dirty viewer documentation SHA-256 `598255b213be3399256c0e8f7915456f31bb3be189e5935d913684225e1501db`; `docs/NVR.md` `d6697fe75f7939bed2dc5749b971dddbd9c7e39e0fd3188213c378d8f628e004`.
- Dirty source supports Live SD/HD route/variant assertions, single-use JTIs, 30-second renewal and explicit p2p/TURN listeners. It does not implement the requested historical source/UTC reader. HEAD alone does not include those dirty Live changes; reconcile them before connector implementation. Installed build/config remains **UNKNOWN**, owned by the separately authorized device/release step.

## Root integration hunks

1. `libs/contracts/src/index.ts`: add `export * from './recording-historical-session';`. This module is browser safe (zod/WHATWG/number functions only). In the existing API Gateway command registry, register all six `RECORDING_HISTORICAL_COMMANDS` values with the corresponding `HistoricalSessionInternalSchemas` values; retain existing strict unknown-command handling. Coordinate that one hunk with the list/filter worker touching `api-gateway-commands.ts`, and update the generated command inventory through the established path.
2. `services/recordings/src/modules/shared-domain-imports.ts`: import `HistoricalSessionEntity, HistoricalSessionSchema` from `../historical/historical-session.model` and append that model to the existing `MODEL_DEFINITIONS`. It uses the existing Recordings DB. No new DB, recording catalog or universal storage owner.
3. `services/recordings/src/modules/recordings.module.ts`: add `HistoricalSessionController` to controllers and `HistoricalSessionStore`, `HistoricalSessionService`, `HistoricalSessionWorker` to providers. Supply `HISTORICAL_SOURCE_AUTHORITY` using actual topology/IAM/device-identity owners. Optional `HISTORICAL_READER_CONTROL` must use an authenticated, idempotent, abortable connector-close transport. Its absence never claims cleanup success; source leases must still expire independently. A default/mock authority must never be installed.
4. `services/api-gateway/src/api-domain.module.ts`: add `HistoricalSessionsController` and `HistoricalSessionsService` to the Recordings bundle, preserving the global OIDC/legal/role/permission/audit chain. Add the existing `RtspAuthService` to that bundle if the selected group does not already provide it. Add a conditional `{ provide: HISTORICAL_GRANT_ISSUER, useExisting: RtspAuthService }` provider when Recordings is selected, following the existing preview-ticket provider pattern. No issuer means open fails before owner reservation.
5. `services/api-gateway/src/services/rtsp-auth.service.ts`: reuse existing key/JWKS/issuer with the exact method below; do not create another key or environment secret. Add its direct typed imports and extend its existing source suite to decode/verify these signed claims. The standalone helper already refuses stale/future/non-second-aligned grants.

```ts
async issueHistoricalSessionTicket(input: HistoricalControlGrant) {
  const grant = historicalTicketClaims(input);
  const jwks = await this.jwksPromise;
  const ticket = await new SignJWT(grant.payload)
    .setProtectedHeader({ alg: 'RS256', kid: jwks.keys[0]?.kid, typ: 'JWT' })
    .setIssuer(this.issuer).setSubject(grant.subject)
    .setAudience(grant.audience).setJti(grant.jti)
    .setIssuedAt(grant.issuedAt).setExpirationTime(grant.expiresAt)
    .sign(await this.privateKeyPromise);
  return { ticket, expiresAt: new Date(grant.expiresAt * 1000).toISOString() };
}
```

6. Implement the concrete `HistoricalSourceAuthority` adapter. `readCapability` must first resolve fresh `recording.files.read` for the exact principal/tenant/canonical camera/time, then read authenticated enrolled-device historical advertisement and trusted recorder/channel mapping from their existing owners. Missing historical advertisement returns undefined, producing `connector_update_required`; a version string, Live readiness or caller-supplied capability is insufficient. `verifyAcknowledgement` must verify actual active enrolled-device proof bound to the exact acknowledgement/session/command/source/boot. An internal token plus a caller-claimed device identity is not that proof.
7. Connector acknowledgement transport must call the owner `acknowledge` command with its verified source proof. There is deliberately no human HTTP acknowledgement route. Public close does not require current recording permission, but global human auth and the owner’s exact tenant/principal/session binding still apply, so revoked readers can release only their own resources.

## Frozen connector protocol

Consume `libs/contracts/src/recording-historical-session.ts` for exact fields. `protocol=recording-historical-v1`, `ticketKind=recording_historical`, audience `veyviz-recording-historical:{tenant}:{connector}`. JWT subject equals grant subject; `jti=commandId`, `iat=issuedAt/1000`, `exp=expiresAt/1000`, integer seconds. Assertions are at most 30 seconds, owner timestamps second-aligned, and source reader lease is no later than signed expiry. All offer/control fields must repeat the signed binding and requested UTC interval exactly; no URL/credentials accepted from the browser. Use the enrolled key, current boot/source version, replay protection and actual existing host/NVR/Live-priority admission. A matching command retry must not open a second reader. Unsupported codecs stay unavailable; no hidden software encoder or cloud Live substitution.

Actual opened/positioned acknowledgements include source UTC and media position, never invented timer values. `ready` means source reader acceptance, not displayed-frame proof. Paused/seek/rate states are source-acknowledged. Closing/rejected acknowledgements confirm `readerClosed=true`; pending/failed cleanup never frees the durable connector slot or drops the binding. Late authenticated terminal closure may finish a closing session; stale opened acknowledgements cannot reopen it. Watchdog expiry must stop media without a client or Hub process. Root must separately qualify actual first/last historical frames/time, direct and forced TURN, revoke, restart/close, existing five SD streams and resource/temperature/throttle behavior.

The current Hub admission intentionally allows one historical reader per enrolled connector until multi-reader hardware budgets are qualified; the actual connector remains the authority over shared host/NVR/Live resource use. Expiry cleanup is bounded to 20 selected rows / 5 seconds per pass, 3 seconds per close attempt, fair next-attempt scheduling, and retained intent on failures. No TTL deletes pending cleanup. Audit-history/closed-row policy retention and real Mongo index installation still need their selected owner/migration qualification; source tests are not those proofs.

## Focused Cloud selectors

- Contracts build, then `node --test libs/contracts/src/recording-historical-session.test.mjs` (4 cases).
- Recordings Jest: `src/historical/historical-session.service.spec.ts`, `src/historical/historical-session.store.spec.ts` (11 cases), plus Recordings typecheck. These use store fixtures/model query assertions, **not real Mongo**; add a real Cloud Mongo CAS/index/restart exercise before acceptance.
- Gateway Jest: `src/api/recordings/historical/historical-sessions.service.spec.ts` (6 cases), plus existing RtspAuth signer regression and Gateway typecheck after root signer/registration integration.
- All application checks **NOT_RUN** by this worker. Source diff/whitespace preparation only. No Cloud submission, provider/device contact or runtime mutation.

Remaining joins: concrete owner capability/proof adapter, actual connector historical reader and authenticated acknowledgements/close transport, root registrations/signer/catalog, browser/native peer client and actual field proof. Do not mark REC-20/21, E1 or CON-02..06 complete from unregistered source alone.
