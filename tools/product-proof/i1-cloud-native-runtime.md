# I1 same-job Cloud sender

This source reuses the exact qualified Core and HTTPS request function. Only the Linux credential custody and process boundary change. It does not authorize a grant, issue a certificate, publish a rule or submit a Cloud job by itself.

The admitted Cloud job creates `/run/veyviz-private` and `/run/veyviz-private/i1-<actual BUILD_ID>` with mode0700 and its own UID, then writes the following configuration and the fresh run manifest with mode0600. All seven files have distinct names in that directory. No key, passphrase, bootstrap token, cookie or user credential enters a source archive, argument, log or GCS object.

```json
{
  "buildId": "<actual Cloud BUILD_ID>",
  "endpoint": "https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2",
  "manifestPath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/manifest.json",
  "statePath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/state.json",
  "commandPath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/command.json",
  "stopPath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/stop",
  "certificatePath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/client.cert.pem",
  "encryptedKeyPath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/client.encrypted.pem",
  "passphrasePath": "/run/veyviz-private/i1-<actual Cloud BUILD_ID>/passphrase.private"
}
```

The configuration itself also remains in this protected directory. The manifest is the original exact30-minute, two-camera Core manifest with fresh post-publication projections. Historical projections, old IAM approvals and caller labels cannot establish current authority.

1. In that Cloud job, `node tools/product-proof/i1-cloud-native-runtime.mjs prepare <private-config-path>` generates an encrypted PKCS8 key and passphrase only there. Its output contains public CSR, SPKI/CSR hashes and exact job/run/manifest identity. A repeated prepare retains that key; partial enrollment holds instead of silently replacing it.
2. Through the visible service-client admin Bootstrap dialog, Root issues a fresh short-lived token and pastes only the public CSR. The new **Exchange CSR for certificate** action uses the current session, CSRF/origin and authenticated tenant. Its BFF checks canonical Gateway GETclient admin+configure authority, calls the existing token-bound bootstrap certificate owner and rechecks current exact active certificate and login epoch. Root uses **Download public certificate**, which contains no token. The legacy bootstrap bundle download is a different action and must never be transferred to Cloud.
3. Transfer only that public certificate JSON and the independently retained canonical bootstrap CA fingerprint through the existing scoped create-only public-artifact custody. In the SAME job, `node tools/product-proof/i1-cloud-native-runtime.mjs install <private-config-path> <public-certificate-json-path> <public-ca-fingerprint>` verifies the real CA signature, exclusive service-client SAN/clientAuth, retained private key/SPKI, CSR hash, job/manifest and validity. The public packet copy is mode0600 in the private directory. The final argument is a public certificate fingerprint, not a credential.
4. Root's sole effect owner writes `{"step":"A6"}` to the private command path, then invokes `node tools/product-proof/i1-cloud-native-runtime.mjs send-next <private-config-path>` in that SAME job. Each invocation is a new sender process. It holds an exact kernel-birth lock, persists and fsyncs pending original Core bytes before send, and commits only a matching actual owner accepted/duplicate reply. Failed/lost acknowledgment retains both pending bytes and command. The next invocation retries identical bytes. After A6/B2/B7, A_REPLAY requires duplicate acknowledgment of the original A6 event; then the original clear/reopen/final-clear steps and actual clear intervals apply. A private stop marker or expired manifest holds further sends. Root must stop/reconcile the source before any fixture inverse writes.

The Cloud credential is deliberately not recoverable across build jobs or machine loss. A new job requires fresh canonical enrollment and scoped admission, with cleanup of any prior certificate. The source's BUILD_ID check is a guard; actual Cloud provenance and operator/effect admission remain separately required. The current owner may still reject an event for certificate, IAM scope, expired work, source handover or stale projection; those responses never advance Core state. No human bearer or internal token substitutes for machine mTLS.

The CA currently supports global whole-day leaf validity, not a per-request30-minute certificate. The simulation is limited by its original exact30-minute manifest, camera IAM/work expiry and stop/revoke cleanup. The certificate is revoked via the actual admin owner during cleanup; this source does not change CA policy or claim a30-minute X509 lifetime. The remote configuration reads are preflight snapshots, not cross-service revocation leases.

Cloud-only qualification: retain original `node --test tools/product-proof/i1-two-camera-core.test.cjs` Core8 and add `node --test tools/product-proof/i1-cloud-native-runtime.test.mjs` in an actual BUILD_ID job with installed device-identity dependencies. The new fixture performs real Linux private-file/key/CSR/X509/kernel-lock operations and kills/restarts real Node child processes through the complete original Core sequence and wall-clock clear intervals. Its issuer, admin/TCP/HTTP replies, published projections and measurement owner are explicit synthetic boundaries. Run Web's new CSR BFF/UI specs and full typecheck/build in Cloud. None of this establishes actual admin enrollment, installed Web behavior, real grants/native receipts, privacy actors or full I1 acceptance; Root/release owns those original assertions and compare-before-inverse cleanup.
