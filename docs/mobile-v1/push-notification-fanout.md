# Mobile Push And Notification Reconciliation

Status: `UNIMPLEMENTED_END_TO_END`; release remains `NO_GO`.

The recovered client contains Expo notification dependencies and candidate device-registration/tap-resolution contracts. The additive mobile BFF implemented for other mobile workflows does not establish an end-to-end push capability. No approved device/token authority, durable push job/fanout owner, FCM/APNs sender, retry/dead-letter path, or provider configuration has been proven present as a complete chain.

Do not claim notification inbox/read/resolve, production device registration, token lifecycle, fanout, delivery retries, deep-link delivery, revoke handling, FCM, or APNs are implemented end to end. Local tests may establish only client request shaping, candidate route contracts, and fail-closed behavior.

Implementation must precede release proof. Closure requires an approved backend authority and sender, provider-secret governance, token handling review, per-user/device authorization, foreground/background/logged-out tap behavior, wrong-tenant and revoked-device denial, retry/dead-letter behavior, audit readback, Galaxy F22 delivery, iOS delivery, and redacted canary artifacts. No end-to-end implementation or delivery proof is accepted today.
