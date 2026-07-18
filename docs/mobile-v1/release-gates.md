# Mobile V1 Release Gates

Status: `NO_GO`.

## 2026-07-17 Scope

Backend authority and rollout are proved at Helm revision `64`, and the affected source regression is `979/979`. The repaired Galaxy pre-login matrix passes Back, IME clearance, 48 dp legal targets, and crash/ANR checks. Physical iOS validation, actual FCM/APNs delivery evidence, and signed Android/iOS artifacts plus canary-monitoring/rollback proof are approved exemptions for this scoped run; exemptions are excluded, never marked `PASS`.

| Gate                             | Minimum pass condition                                                                                                  | Current result                                                                                             |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Additive scope                   | Only intentional mobile client, contracts, owners, thin Gateway, default-off Helm/bootstrap, and evidence paths changed | Local release-evidence verifier passed at the integration commit; this is scope proof only                 |
| Mobile BFF / experience boundary | Gateway uses one hop; owner performs composition/policy; deployment is disabled by default                              | Integration, focused tests/build, and deployment source pass locally; no live rollout proof                |
| Client and focused source gates  | Mobile, contracts, Gateway, Alerts, Recordings, and mobile-experience focused tests/builds pass                         | Local pass recorded for `aef85de3`; exact-candidate consolidated rerun remains required                    |
| Identity/default-off             | PKCE client bootstrap rendered off by default; token/tenant/session denials pass live                                   | Local source proof only; live pending                                                                      |
| Android Galaxy F22               | Final signed candidate passes auth, tenant, media, export, offline, accessibility, security, performance                | Debug launch pass only                                                                                     |
| iOS                              | Signed candidate passes physical-device, VoiceOver, privacy, TestFlight checks                                          | Pending                                                                                                    |
| Two-tenant security              | KGF/Pukalakkatt admin/viewer positive and negative matrix plus audit readback                                           | Pending                                                                                                    |
| Live media                       | Real SD WHEP and recording playback pass without secret/internal-reference exposure                                     | WHEP Gateway/native path is locally implemented and tested; real-camera/device proof pending               |
| Recording export                 | Owner lifecycle plus authenticated Gateway/client stream, storage, download/share/watermark proof                       | Generation/stream/download/share path is locally implemented and tested; live storage/device proof pending |
| Notifications/push               | Inbox/device/fanout/tap/revoke pass with FCM and APNs                                                                   | End-to-end push authority/provider fanout is unimplemented; client candidates are insufficient             |
| UAT                              | Credentialed KGF and Pukalakkatt workflows receive operator signoff                                                     | Pending                                                                                                    |
| Performance/observability        | Device and pilot budgets plus monitors pass                                                                             | Pending                                                                                                    |
| Canary/rollback                  | Default-off deployment, allowlisted canary, web regression, rollback rehearsal pass                                     | Pending                                                                                                    |
| Stores/legal                     | Signed Android/iOS artifacts, privacy/legal, console checks, approvals pass                                             | iOS/store unproven; Android has debug/device partial evidence only                                         |

Promotion requires every applicable row to pass in one controlled release window. A local green suite, source-present owner, or debug device launch cannot promote the branch.
