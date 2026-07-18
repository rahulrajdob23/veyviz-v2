# Mobile v1 Human Readiness Checklist

Decision today: `NO_GO`.

Use `CODE-COMPLETE` only for locally implemented and locally verified behavior. Use `EXTERNAL BLOCKER` for missing backend/provider/test-environment capability. Use `PENDING PROOF` when the capability may exist but the required evidence has not been supplied.

## Checklist

| Area | State | Evidence or blocker | Owner action to close |
| --- | --- | --- | --- |
| Mobile screen bundle and local navigation | `CODE-COMPLETE / LOCAL_PASS` | Existing local contract and exact-screen evidence. | Keep hashes and final build provenance linked. |
| Native client bounds and redaction guards | `CODE-COMPLETE / LOCAL_PASS` | Local tests only; not live authorization proof. | Attach same-window live request/audit evidence. |
| KGF admin/viewer UAT | `EXTERNAL BLOCKER` | No authenticated tenant matrix run. | Provide non-repo test users, scoped data, and redacted UAT artifact. |
| Pukalakkatt admin/viewer UAT | `EXTERNAL BLOCKER` | No authenticated tenant matrix run. | Provide non-repo test users, scoped data, and redacted UAT artifact. |
| Android Galaxy F22 | `PENDING PROOF` | Partial exact-render proof only; full acceptance is open. | Re-run exact signed build for auth, offline, accessibility, performance, media, push, export, and crash checks. |
| iOS device lane | `EXTERNAL BLOCKER` | No macOS/signed build/iPhone/TestFlight/VoiceOver evidence. | Run the required recent and older-device matrix. |
| WHEP SD camera | `CODE-COMPLETE / PENDING PROOF` | Default-off Gateway token/proxy source, native WHEP runtime, and focused local contracts exist; no real-camera device proof. | Deploy the approved path, then prove allowed, expired, wrong-camera, and cleanup flows. |
| Push provider | `EXTERNAL BLOCKER` | No FCM/APNs provider configuration or delivery proof. | Supply provider-owned runtime configuration and redacted registration/fanout/tap/revoke evidence. |
| Recording export | `CODE-COMPLETE / PENDING PROOF` | Private export worker, authenticated Gateway byte stream, native download/share runtime, and focused local contracts exist; no live storage/device proof. | Prove permission, async status, native download/share, failure, and cleanup. |
| Security and tenant crossing | `PENDING PROOF` | Matrix exists; no live KGF/Pukalakkatt denial/audit evidence. | Execute all rows in `mobile-v1-security-tenant-matrix.md`. |
| Performance | `PENDING PROOF` | Budgets exist; no Galaxy or pilot-volume result. | Run device measurements and the approved mixed pilot scenario. |
| Canary | `PENDING PROOF` | Additive mobile backend is present and default-off; no deployed allowlist, monitor, or pilot window has been evidenced. | Name owners, enable phases, and attach same-window monitor evidence. |
| Rollback | `PENDING PROOF` | Rollback steps are documented; rehearsal absent. | Rehearse flag/allowlist removal and prove web health and denial afterward. |
| Android store | `PENDING PROOF` | Local render APK is not production signing or Play Console proof. | Produce signed artifact and complete Play internal-test gates. |
| iOS store | `EXTERNAL BLOCKER` | No signed archive/TestFlight or App Store review evidence. | Complete Apple signing, privacy/legal, TestFlight, and reviewer gates. |
| Release decision | `NO_GO` | Multiple external blockers and missing evidence remain. | Change to `GO` only after every release gate is `PASS` in one controlled window. |

## Final Signoff Questions

- Can an admin and viewer in both KGF and Pukalakkatt see only their own tenant?
- Can every cross-tenant, wrong-resource, expired-session, expired-token, and revoked-device path be shown as denied with safe audit references?
- Is WHEP SD playback proven on Android and iOS without exposing internal media or storage details?
- Is push proven for provider delivery, logged-in/out taps, permission re-check, and revoke?
- Is export proven from authorization through private download/share and cleanup?
- Are performance budgets met on the named device and approved pilot volume?
- Can operators disable the feature and remove the tenant allowlist quickly, then prove web health?
- Are both store-signed artifacts and console checks complete?

Any unanswered question keeps the decision `NO_GO`.
