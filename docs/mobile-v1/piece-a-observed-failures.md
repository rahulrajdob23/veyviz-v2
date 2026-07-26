# Piece A — what the running system actually returns

Captured 2026-07-25, 18:55–19:08 UTC, from `RZ8RB02EZ6B` (SM-E225F, Android 13),
package `ai.veyviz.mobile.next.preview` versionName `0.1.0` versionCode `60`,
against production (`veyviz-product`). Nothing in the table is inferred; every
status came from an api-gateway access log line. Both tenants were walked on the
same installed build, with no rebuild and no reinstall between them.

Sites under test: `sparemate` / "Sparemate Chalakudy", `kgf-studio` / "KGF Studio
Vennala".

## What the gateway returned

| Screen        | Tenant       | Request path                                     | HTTP status | `code` in body | `detail` / owner message       |
| ------------- | ------------ | ------------------------------------------------ | ----------- | -------------- | ------------------------------ |
| Plates        | `sparemate`  | `POST /api/mobile/v1/lpr/visits/search`          | 201         | none           | success — empty result set     |
| Plates        | `kgf-studio` | `POST /api/mobile/v1/lpr/visits/search`          | 201         | none           | success — empty result set     |
| Notifications | `sparemate`  | `GET /api/mobile/v1/notifications`               | 200         | none           | success — empty result set     |
| Notifications | `kgf-studio` | `GET /api/mobile/v1/notifications`               | 200         | none           | success — empty result set     |
| Recordings    | `sparemate`  | `GET /api/mobile/v1/recordings`                  | 502 / 500   | none           | `mobile_owner_tenant_mismatch` |
| Recordings    | `kgf-studio` | `GET /api/mobile/v1/recordings`                  | 502 / 500   | none           | `mobile_owner_tenant_mismatch` |
| Alert still   | `sparemate`  | `GET /api/mobile/v1/alerts/:alertId/preview` ×32 | 404         | none           | `media not found`              |
| Alert still   | `kgf-studio` | `GET /api/mobile/v1/alerts/:alertId/preview` ×32 | 404         | none           | `media not found`              |

No response carried a `code` field. Every failure identifier above is the
`message`, which is what the gateway logs and what the problem-details body
carries as `detail`.

The two Recordings numbers are both observed and they disagree with each other:
`ProblemDetailsFilter` logged `"status":502`, while the `http_request_error`
event for the same `requestId` logged `"statusCode":500`. Not explained here.

Requests as sent:

- `GET /api/mobile/v1/recordings?page=1&limit=20&siteId=sparemate-chalakudi&from=1784919452093&to=1785005852093`
- `GET /api/mobile/v1/recordings?page=1&limit=20&siteId=kgf-studio&from=1784920037336&to=1785006437336`

## Two reported failures did not reproduce

- **Plates and Notifications did not claim the session had expired.** On both
  tenants both screens returned success and rendered their empty states ("No
  matching visits", "No current notifications."). The 401 recorded on 2026-07-25
  was not reproducible today on either tenant.
- **KGF Recordings was not a 403.** The previously recorded "Access restricted —
  This account is not authorized to view these recordings." did not appear. KGF
  now fails identically to Sparemate, with the same owner message, and the
  device showed the same "temporarily unavailable" copy on both.

## Alert preview: where the 404 comes from

- [ ] `alerts.mediaMetadata` refused (alert not found, camera not in scope, or no
      object ref on the row)
- [x] metadata resolved but the object was not in storage
- [ ] unknown — could not tell from the logs

Reasoning, from the logged message text plus source:

1. The logged message is exactly `media not found`.
2. Every 404 the alerts owner can raise on this path uses a distinct message:
   `Alert <id> not found` (`services/alerts/src/app.service.ts:1836`),
   `Alert for camera "<id>" not found` (`:1890`), and `alert media not found`
   (`:1265`).
3. `throwRpcHttpException` re-raises the owner's message verbatim
   (`services/api-gateway/src/common/rpc-http-error.ts:141-143`), so an owner
   rejection would have surfaced one of those three strings.
4. Bare `media not found` is produced only inside the gateway's own
   `services/api-gateway/src/api/media/media.service.ts` — lines 341, 391, 421,
   452, 455 and 459.
5. Of those, the tenant check (341) and the camera check (343 → 452/455/459)
   re-test values the owner already tested and then returned
   (`app.service.ts:1258` checks `alert.cameraId`; `:1282` returns that same
   `alert.cameraId`), and line 421 cannot fire on an authenticated request. The
   remaining branch is 391: `createPrivateMediaReadStream` failed with an
   object-unavailable error.

**Residual alternative, not excluded.** The alerts owner compares camera ids
after `normalizeId` (`app.service.ts:1885-1888`) while the gateway compares
trimmed raw strings (`media.service.ts:457-459`). A camera id whose normalised
form differs from its raw form would pass the owner and fail the gateway, also
producing `media not found`. Task 8 should confirm which branch fires before
changing anything.

## Recordings: where the failure comes from

`mobile_owner_tenant_mismatch` is thrown at
`services/mobile-experience/src/projection.ts:283`, inside `assertOwnerTenant`,
reached through `responseRows` from `boundedOwnerPage`
(`services/mobile-experience/src/mobile-experience.service.ts:1201`). It fires
when **any** owner row's `tenantId` field is absent or differs from the
requesting tenant — note that a missing field counts as a mismatch
(`projection.ts:279-281`).

The recordings owner does populate the field on list rows
(`services/recordings/src/services/recordings.service.ts:437`), and it filters
by tenant before projecting (`:126`). Why the assertion nonetheless fails is not
determined here; that is Task 9's first step.

Both tenants fail identically, which is more consistent with a shape or
normalisation problem than with one tenant's data being wrong.

### Determined (Task 9): the running recordings image predates the fix

The source is already correct; the deployed image is not.

1. `toListItem` did not emit `tenantId` until commit `4a8f22f0`
   ("fix(recordings): retain tenant provenance in owner rows", 2026-07-21), and
   `assertOwnerTenant` has been in Mobile Experience since `1e595f1e`
   (2026-07-18). Between those two dates every recordings list row reaches the
   assertion with no tenant field, and a missing field is a mismatch.
2. The prior diagnosis is recorded at `docs/mobile-v1/track-e-recordings-owner-rca.md`,
   which states explicitly that the fix was proven locally and never deployed.
3. Production confirms the image was never rolled. Over the last 30 days the
   `recordings-service` container in `veyviz-product` has logged from exactly one
   pod, `recordings-service-767cbbd568-6kg2j` — one ReplicaSet, no restart, no
   redeploy — so the running build predates 2026-07-21 and therefore predates the
   fix. Helm revision 95 (2026-07-19) rolled only MQTT Bridge.

Consequences, all consistent with what was observed: both tenants fail
identically because the failure is structural, not data-dependent; Alerts
succeeds on the same session because the alerts owner already emits `tenantId`;
and the fail-closed behaviour is correct — Mobile Experience cannot tell an
untagged row apart from a foreign one, so it refuses it.

No source change is required. This half of Task 9 is closed in source and
**cannot be verified without deploying the recordings service**, which the
`NOT_READY` verdict does not authorise.

### KGF is no longer a permission failure

Task 9's plan text assumed KGF's Recordings failure was a `403` for a missing
`recording.files.read` grant. The capture above overturns that: KGF returns the
same `502 / mobile_owner_tenant_mismatch` as Sparemate. There is no IAM change
to record, and none should be applied on this evidence.

### Why one request logged both 502 and 500

`assertOwnerTenant` throws `RpcException({ statusCode: 502 })`. `ProblemDetailsFilter`
reads `statusCode` and emits the correct `502`. The tracing interceptor
(`services/api-gateway/src/common/request-tracing.interceptor.ts:63-68`) inspects
only `err.status` and `err.getStatus()`, neither of which an RPC error object
carries, so it falls through to its `500` default. One failure, two log lines,
one of them wrong. Cosmetic; it does not affect what the client received.

## Notes

- **The plan's log query names the wrong container.** The api-gateway container
  in `veyviz-product` is `api-gateway-core`, not `api-gateway`, and the gateway
  writes structured JSON to `jsonPayload`, not to `httpRequest`. The query that
  works is:

  ```bash
  gcloud logging read \
    'resource.type="k8s_container"
     resource.labels.namespace_name="veyviz-product"
     resource.labels.container_name="api-gateway-core"
     jsonPayload.event="http_request_complete"
     jsonPayload.route:"/api/mobile/"' \
    --project veyviz-product --freshness=25m --limit=300 --format=json
  ```

  Failure reasons are on the sibling `jsonPayload.event="http_request_error"`
  entries, keyed by the same `requestId`.

- **The gateway logs only its IAM calls, never its owner calls.** The
  `internal_rpc_complete` / `internal_rpc_error` events come from a single site,
  `services/api-gateway/src/auth/permissions-resolver.service.ts:709`. The
  absence of an `alerts.mediaMetadata` entry in the logs therefore says nothing
  about whether that call was made. This cost time; it is recorded so the next
  reader does not repeat it.

- **The alert stills fail 32 times per screen load**, once per rendered row, and
  every one returns 404. Nothing is cached across the failures.

- **Dashboard tiles read "Not available"** for both Alerts and Recordings while
  the Alerts screen showed 519 (Sparemate) and 14 (KGF) totals on the same
  session. This is the omission at
  `services/mobile-experience/src/mobile-experience.service.ts:1623` and is
  already covered by Tasks 4–7.

- **The LNPR header contradicts its own body** on both tenants: "1 / TOTAL
  DETECTIONS · 0 OF 0 LOADED" above "No matching visits". Observed, out of this
  task's scope.

- **Alerts show raw identifiers** on both tenants — camera `cam-03` / `cam-04`,
  floor and zone `sparemate-chalakudy-ground / sparemate-chalakudy-ground-zone2`
  and `full-screen-cinemas-ground / full-screen-cinemas-ground-reception`. That
  is piece B, not piece A.

- **Unrelated production errors seen in the same window**, none of them on a
  mobile route, recorded because they were in front of me and nobody has them
  written down: `watchlist-service` is logging `connect ETIMEDOUT
10.53.13.187:3000` every four seconds continuously; `analytics-service` logs
  `camera not found` every ten seconds, which surfaces as a 500 on
  `POST /api/live/state/upsert` and as `live_state_post_http_500` in
  `mqtt-bridge` for `sparemate-chalakudy-ground/cam-05`.

- **Credential handling.** Both tenant passwords were entered with
  `adb shell input text` and appear in no file, commit, log or URL. A 33,699-line
  `adb logcat -d` dump taken after both sign-ins was searched for each password:
  0 occurrences of each. Both passwords still need rotating, because they exist
  in the operator's session transcript.
