# Webhook Receiver Unblock Packet - 2026-07-07

## Status

`BLOCKED_RECEIVER_SIDE`

Veyviz sender wiring is present: the platform-managed signing secret metadata exists, `integration-dispatcher` is wired to `DISPATCHER_SIGNING_SECRET`, the allowed base URL is `https://kgfaiservices.veyviz.com`, and signed requests include the required Veyviz headers.

The live receiver is not accepting those requests yet:

| Route     | Latest result                             | Meaning                                                                                                             |
| --------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Watchlist | `400 watchlist_webhook_signature_invalid` | Receiver reached the route but did not verify the signature with the same effective secret/canonical payload rules. |
| Topology  | `401 forensics_auth_required`             | Receiver reached the route but is enforcing the forensics auth contract instead of topology webhook verification.   |

## Receiver Fix Required

1. Configure the receiver-side watchlist verifier with the same current platform-managed Veyviz webhook signing secret value.
2. Configure `/api/topology/webhook` as a topology webhook receiver, not as a forensics-protected API route.
3. Verify HMAC using the raw body and Veyviz headers, including tenant, domain, timestamp, replay window, event ID, and event type.
4. Reject wrong-tenant, wrong-domain, wrong-route, stale-timestamp, and unsupported-event requests.
5. Return a request ID or delivery receipt ID on 2xx so canary artifacts can be matched to receiver logs.

Do not print, paste, or commit the signing secret.

## Acceptance Criteria

- Watchlist live canary returns 2xx with a receiver request ID.
- Topology live canary returns 2xx with a receiver request ID.
- Receiver logs contain the canary event IDs from Veyviz artifacts.
- Negative tenant/domain/event tests fail closed.

Canonical artifact: `artifacts/product-readiness/webhook-receiver-unblock-packet-20260707.json`.
