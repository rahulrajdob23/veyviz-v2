# Notifications connected UI — prepared, not executed

Root owns the serial launch. Run from `E:/vw/veyviz-mobile-app-v2` after current compiled Alerts, Gateway, shared dependencies and Web build are ready, Mongo replica set is PRIMARY at `127.0.0.1:51469`, and ports 3001/3100 are free:

```powershell
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.cjs
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/notifications-ui/browser.cjs
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/notifications-ui/local-upstreams.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.cjs
```

The three `node --check` commands passed on 2026-10-02 after root authorized syntax checks. No harness execution, suite, browser, service or build was launched by the preparer. No product source was edited. Runtime receipts are absent until root runs. Driver refuses to overwrite existing `connected-ui.json`, `browser.json`, `web.log` or `browser.log`; move retained evidence to a uniquely named archive inside this directory before a rerun. Fresh isolated Mongo database is retained and named in the receipt/manifest. Cleanup closes only owned children, Nest apps, Mongo connections and loopback receivers, then removes the exact newly generated OS-temp callback fixture key. No collection/database cleanup is performed.

| Original matrix IDs | Exact finite variant/oracle |
| --- | --- |
| N02/N03/N06 | Actual HTTP adapter accepts full request then loses response; actual SMTP accepts DATA then loses final acknowledgement. Actual owner returns `state=unknown`, `status=retry_dead`, `providerAcceptanceState=indeterminate`; independent cold connection, API, sheet and cold reopen must keep the same owned logical jobs. |
| N03/N05 | Public nonexistent resend is 404; delivery section has no retry/resend control. Actual internal owner retry/resend skip ambiguous jobs; direct owner resend refuses. Persisted row, attempt count and capped physical receivers remain unchanged. No new resend feature is claimed. |
| N01/N04/N05 | Separate actual known HTTP receipt receives genuine HMAC callback through actual Gateway raw-body transport and Alerts verification/store. Wrong signature=403; correct signature with wrong tenant or unknown provider receipt=404; rows unchanged. Valid callback and exact duplicate=201; owner authenticated delivered must survive Gateway and cold sheet. |
| N07 | Actual NotificationService email path with a missing snapshot persists text/HTML with no attachment and submits exactly one message to local SMTP. Other evidence faults remain unrun. |
| N08 | Existing payload/recipient hash and logical job survive a new actual owner instance and cold Mongo read. Queued provider replacement and worker-crash variants remain unrun. |
| N09 | Not run: external sends are prohibited in this round. Local SMTP/HTTP is not a substitute for N09 acceptance. |

Two HTTP requests and two SMTP DATA messages are the maximum expected fixture effects. Both receivers bind strictly `127.0.0.1` on ephemeral ports. All NotificationService config is explicitly injected from synthetic local values; inherited provider credentials/secret files are inaccessible through the config leaf. Other providers are disabled. Missing-media path uses no snapshot URL/fetch. Callback key is newly generated, never recorded in manifest/receipt/log, and used by the actual verifier through its required secret-file contract. DNS fixture aliases only `api-gateway-core` and `api-gateway-alerts`; product upstream allowlists, HTTP responses, RolesGuard, PermissionsGuard, raw callback transport, filters and owner token checks execute.

Identity/IAM are controlled leaves, using native `seedLocalSession` and exactly admitted fresh fixture tenant. Synthetic Alert rows seed the read journey only, with real Alert schema and actual owner reads; no Alert creation, realtime fanout, Keycloak/mTLS, camera-scoped permission completeness, provider vendor interoperability, GCS storage, or staging acceptance is claimed. There are no fulfilled product responses or synthesized persistence successes. Browser blocks business mutations; only native auth discovery/ws-ticket writes are allowed. The explicit nonexistent resend probe uses an owned alert ID and expects 404.

## Expected source-backed baseline failures

`services/api-gateway/src/common/delivery-proof-sanitization.ts` currently strips owner `state`, `providerAcceptanceState`, `callbackEvidence` and `dryRun`. `apps/web/lib/delivery-truth.ts` also lets an explicit unknown state fall through to `status=retry_dead` → failed. Therefore actual owner unknown may display **Could not be sent**; authenticated owner delivered may display **Submitted to messaging service**. Browser oracle requires **Delivery status unavailable** and **Delivered**, preserves bounded actual wire shape/rendered text and fails truthfully. It never changes these expectations to fit current output. Root owns any product repair after this baseline.

Lost-ACK unknown jobs have no usable provider receipt and are excluded by current callback matching (`status=sent`); callback reconciliation of these jobs is not supported by this proof. Separate receipt-known positive control avoids inventing one. Public delivery-list route currently has no object-camera-scope propagation; generic wrong-permission denial is tested, camera-scoped authorization remains an explicitly separate gap.

Evidence after launch: `connected-ui.json`, `browser.json`, `manifest.json`, `web.log`, `browser.log`, retained isolated Mongo database. Receipts expose only owned IDs, bounded states, hashes, synthetic rendered truth, response status and harness stack frames; no raw recipient or vendor credential payloads.
