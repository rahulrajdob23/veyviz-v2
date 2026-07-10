# Mobile Push Notification Fanout Readiness

## Current Mobile Endpoints

- `POST /api/mobile/v1/devices/register`
  - Requires `MOBILE_API_V1_ENABLED`.
  - Stores device metadata for the authenticated principal.
  - Forwards a push token only when `MOBILE_PUSH_ENABLED=true`.
  - Hashes and AES-GCM encrypts the push token in the API Gateway before topology persistence.
  - Returns only scrubbed device metadata.
- `GET /api/mobile/v1/devices`
  - Lists current-principal devices from topology.
  - Uses `Cache-Control: no-store`.
  - Does not return push tokens, push-token hashes, or encrypted push tokens.
- `DELETE /api/mobile/v1/devices/:deviceId`
  - Disables only the current principal's device row and revokes matching sessions.
  - Uses `Cache-Control: no-store`.
- `GET /api/mobile/v1/notifications`
  - Lists tenant/principal-scoped notification rows.
  - Rechecks referenced alert, camera, recording, or LNPR resource access before returning rows.
  - Scrubs push-token fields, unsafe media/storage URLs, and LNPR plate text.
- `POST /api/mobile/v1/notifications/read`
  - Marks only current tenant/principal notification rows read.
- `POST /api/mobile/v1/notifications/resolve`
  - Reloads the notification row and rechecks the referenced resource before returning a deep-link target.

## Readiness Slice Added

`services/api-gateway/src/api/mobile/mobile-push-fanout-readiness.ts` provides a small, testable readiness contract for future push workers/controllers. `services/api-gateway/src/api/mobile/mobile-push-fanout.service.ts` adds a notification-scoped dry-run fanout planner. Neither path sends live FCM/APNs traffic or exposes provider secret values, secret references, raw tokens, or encrypted tokens.

The readiness contract checks:

- `MOBILE_PUSH_ENABLED=true`;
- a push-token hash secret is available through `MOBILE_PUSH_TOKEN_HASH_SECRET` or the existing internal-token fallback;
- a push-token encryption secret is available through `MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET`;
- at least one provider is configured by reference:
  - FCM: `MOBILE_FCM_PROJECT_ID` plus `MOBILE_FCM_CREDENTIALS_SECRET_REF` or `MOBILE_FCM_SERVICE_ACCOUNT_SECRET_REF`;
  - APNs: `MOBILE_APNS_BUNDLE_ID`, `MOBILE_APNS_TEAM_ID`, `MOBILE_APNS_KEY_ID`, and `MOBILE_APNS_KEY_SECRET_REF`.

The contract returns booleans and blocker codes only. It intentionally does not return raw provider secret values, private keys, token strings, or secret reference paths.

The fanout planner calls topology through `mobile.push.recipients.list`, which:

- loads one non-expired notification by tenant and notification id;
- selects only enabled `ios`/`android` devices for that notification's principal;
- honors notification `deviceId` scoping when present;
- returns encrypted tokens only to the internal API Gateway caller;
- records topology audit context without push-token hashes or raw tokens.

The API Gateway planner decrypts tokens only inside the sender boundary, maps `android` to FCM and `ios` to APNs, returns counts and safe notification metadata, and stays dry-run when no sender is injected.

## Delivery Job Foundation

Topology now has an additive `mobile_push_delivery_jobs` collection and internal RPC lifecycle:

- `mobile.push.delivery.request`
- `mobile.push.delivery.claim`
- `mobile.push.delivery.complete`
- `mobile.push.delivery.fail`

Jobs are notification-scoped and idempotent by `tenantId + notificationId + idempotencyKey`. They do not store raw push tokens, encrypted push tokens, provider credentials, or per-device snapshots. The claim path re-resolves current eligible devices so disabled devices, devices without encrypted tokens, and devices without active non-revoked mobile sessions are excluded at send time.

API Gateway `MobilePushFanoutService` can request a delivery job and process a claimed job through an injected sender boundary. Provider selection is gated per provider: FCM-only config skips APNs recipients, and APNs-only config skips FCM recipients. Bad ciphertext and sender failures are isolated per recipient and reported as redacted failure counts.

## Focused Coverage

- `mobile-push-fanout-readiness.spec.ts` proves push fanout is disabled when the mobile push flag is off.
- `mobile-push-fanout.service.spec.ts` proves readiness blockers stop topology calls, notification-scoped recipients are planned without token leakage, and raw tokens are passed only to an injected sender boundary.
- `mobile-push-fanout.service.spec.ts` also proves provider-specific gating, bad-ciphertext isolation, sender-error redaction, and delivery claim/complete topology calls.
- The spec proves `MOBILE_PUSH_ENABLED=true` still blocks fanout when no provider reference is configured.
- The spec proves push fanout is blocked when encrypted-token storage is not configured.
- The spec proves provider readiness can be reported from secret references without echoing raw FCM/APNs private-key values or secret reference paths.
- `mobile-sessions.service.spec.ts` proves topology recipient lookup is notification-owner scoped and device-scoped when the notification has a `deviceId`.
- `mobile-sessions.service.spec.ts` proves push delivery request/claim/complete/fail lifecycle, claim-time recipient re-resolution, active-session eligibility, and no token/hash leakage.

## Remaining Blockers

- No live FCM/APNs delivery adapter is implemented in this slice.
- No standalone scheduled/background notification fanout worker process is enabled in this slice.
- No provider credentials or test device tokens were added to the repo.
- No real device token canary, tap/deep-link proof, retry policy, provider error classification, or delivery audit matrix exists yet.
- Production readiness still requires denied-path tests proving revoked devices, disabled devices, wrong-tenant notifications, and no-longer-authorized resource references cannot receive or resolve push notifications.
