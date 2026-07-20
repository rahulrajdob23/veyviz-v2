# Checkback 3a — Track F initial evidence

Date: 2026-07-21  
Branch: `codex/mobile-closure-auth-release-v1`  
Verdict: `LIVE_LIFECYCLE_GATE_FAILED — OVERALL NOT_READY`

This is an evidence-only checkpoint. It does not authorize a deployment,
reconciliation apply, production canary, customer artifact, or provider send.
The acceptance ledger is
`docs/mobile-v1/checkback-3a-acceptance-ledger.csv`.

## v1.3 authority

The bundled `veyviz_customer_release_stabilization_acceptance_ledger_v1_3.csv`
was transcribed into the Checkback 3a ledger without converting missing proof to
PASS. All 27 v1.3 gate IDs are represented. `PASS` requires journey evidence;
source existence, callbacks, tests, builds and healthy pods are insufficient.

## Rejected Live recovery delta

Anchor: `7dffe03345392d57293dee4b769782711276a6a8`  
Rejected/unaccepted candidate: `f454339c2135de4b4dfd557c93a21d0a17124b55`

The exact rejected delta is:

1. `27eaf05d fix(mobile): restart live previews after foreground`
2. `7dc4f322 fix(mobile): recover live grid on Android focus`
3. `19e28e64 fix(mobile): bridge Android activity resume to live recovery`
4. `f454339c fix(mobile): delay Android resume delivery until React is active`

These commits are forensic evidence only. They are not an accepted Live fix and
must not silently enter the release integration candidate. No Live source was
changed by Track F.

## AiSensy dry-run truth gate

Read-only declared configuration for the approved `veyviz-product` profile:

- provider: `aisensy`;
- `alerts-aisensy-dry-run: 'true'`;
- provider endpoint and campaign names are declared;
- campaign key is referenced through the mounted secret-file contract;
- the default chart also fails safe with dry run enabled.

Source proof shows the adapter returns before `fetch` when dry run is enabled,
and the focused Alerts unit test asserts neither AiSensy `fetch` nor Twilio is
called. Therefore the only accepted customer truth is:

```text
Test mode — no message was sent.
sent=false
providerAccepted=false
delivered=false
read=false
```

Current release gate: **FAIL**. The adapter returns a synthetic
`aisensy-dry-run:<alertId>` provider message ID. Downstream delivery processing
can interpret an adapter return as provider acceptance. Until dry run has an
explicit test-only state that cannot become accepted/delivered/read, this is
not delivery proof. No provider request was sent and no real provider canary is
claimed.

The historical `vevyiz-tenants` profile declares dry run false, but it is not an
approved target for this release and is not used as evidence for
`veyviz-product`.

## Provider configuration proof

This proof is source/configuration readback only. It confirms the declared
Helm values and template-to-environment wiring; it does not read secret payloads
and does not prove the currently running pod configuration. Production runtime
readback and a real provider canary remain NOT_RUN and require authorization.

## AUTH-001 status

| Control | Status | Evidence or blocker |
| --- | --- | --- |
| Tenant binding | PARTIAL | Manual KGF and Puk login evidence exists; complete negative matrix is absent. |
| MFA disposition | BLOCKED | No Security-owned release disposition. |
| OS-protected token storage | PARTIAL | Source contract exists; independent final-RC inspection is absent. |
| Refresh rotation and replay rejection | NOT_RUN | Redacted server evidence absent. |
| Session restoration | PARTIAL_PASS | KGF and Puk force-stop restoration was observed on an internal RC. |
| Logout purge and revocation | PARTIAL_PASS | Local purge was device-proven; server revocation proof is incomplete. |
| Denied/offline/wrong-tenant | NOT_RUN | Integrated two-tenant and network-negative matrix absent. |
| Tenant allowlist/rate limits | PARTIAL | Source proof exists; controlled runtime proof is absent. |
| Immediate kill switch | NOT_RUN | No authorized runtime rehearsal. |

AUTH-001 remains PARTIAL and release-blocking.

## Android signing status

`ANDROID-SIGNING-001` is BLOCKED. The available APK is an internal RC signed
with the repository debug certificate. No approved long-lived customer signing
identity, certificate SHA-256, customer-signed APK/AAB, or approved signing
channel has been supplied.

## Rollback status

- Android rollback is documented as uninstalling the internal RC and
  reinstalling a previously accepted APK only when its exact hash and source
  attribution are recorded.
- The last documented production baseline is Helm revision 99 and Mobile
  Experience digest
  `sha256:84c983063c16b5011df6168dac30f1b92f03a2e2aba0da6500e6a094531ec01c`.
- Watchlist reconciliation remains read-only; apply requires separate approval.
- No rollback rehearsal has run for Checkback 3a.

Rollback status is PLAN_AVAILABLE / REHEARSAL_NOT_RUN.

## Track F result

The initial evidence slice is complete, but release closure is not. The Live
lifecycle gate is failed, delivery truth is failed, AUTH-001 is partial,
customer signing is blocked, and rollback rehearsal is not run.

`LIVE_LIFECYCLE_GATE_FAILED — OVERALL NOT_READY`

## Current parallel source closure commits

| Slice | Commit | Evidence level |
| --- | --- | --- |
| Additive v1.3 contracts | `15373df9` | SOURCE_BUILD_AND_FOCUSED_TESTS |
| Watchlist policy, score, recipients | `d237d521` | SOURCE_BUILD_AND_FOCUSED_TESTS |
| Delivery and Reports truth | `ee44c060` | SOURCE_BUILD_AND_FOCUSED_TESTS |
| Alert media and Recordings | `a02a5891` | SOURCE_BUILD_AND_FOCUSED_TESTS |
| Camera, Dashboard and exact navigation | `77d26a20` | SOURCE_TYPECHECK_AND_FOCUSED_TESTS |
| Analytics, LNPR, Notifications and Settings | `9deb4312` | SOURCE_TYPECHECK_AND_FOCUSED_TESTS |
| Live instrumentation | `eba145c4`, `b21e6e38` | SOURCE_INSTRUMENTATION_AND_FOCUSED_TESTS |

These commits are parallel source heads, not one integrated release commit. Their
tests prove bounded source behavior only. They do **not** prove a merged Android
RC, Galaxy F22 behavior, KGF or Pukalakkatt runtime journeys, a production
canary, provider delivery, Watchlist canary, rollback rehearsal, signed customer
artifact, deployed image digest, or Helm revision. No runtime gate is marked
PASS from source evidence.

Current evidence interpretation:

- Watchlist policy, recipient and score gates are PARTIAL on source proof;
  runtime persistence, outage recovery, Web freshness and canary evidence remain.
- Delivery and Report gates are PARTIAL only where source truth is fixed;
  authenticated provider callbacks and real provider/report journeys remain.
- Mobile media, camera, navigation, counters, Analytics, LNPR and language gates
  remain PARTIAL pending integrated physical-device and tenant-negative proof.
- Live remains failed at the runtime lifecycle gate. Instrumentation is accepted
  source evidence, not proof of recovery.
