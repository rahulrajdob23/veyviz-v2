# N09 dispatch remains held

Actual read-only observation on 2026-10-07: native kubectl GET returned Alerts generation 105, observed generation 105, ready replicas 1, image `sha256:ad95b2ee0ad5b0f10db3c6bc3a6d2fedb1b6b006257c8076f3533060ae31b46a`. Candidate required by this packet is `sha256:d022a6129982da03d00fd0aaee8cf75c274c21a05e4d09bc836162412a611888`. No provider lookup was repeated.

The existing native formatter was executed without constructing NotificationService, connecting an owner, authenticating, uploading, or sending. The approved frozen timestamp, subject, email without attachment and five WhatsApp parameters reproduced exactly. Native email with a successful JPEG fetch adds one newline and `Snapshot attached.`; the unchanged review07 approval does not bind those changed email bytes. Native preview: `N09-native-neutral-JPEG-preview-20261007.json`, SHA256 `972ec409444b3d265d9ff9ef74a54e3305a77fb6c511d08e42d8eb8fede8a8c7`. The preview stores only synthetic content and no signed media URL.

There is no supported separate email-attachment disable setting in current `sendEmail`: it always tries to fetch `alert.snapshotUrl`, and successful attachment fetch drives both HTML and text formatting. WhatsApp image enablement does not control this path. A failed snapshot fetch must not be used to force approved email text: that would also fail the intended image delivery proof.

## Runnable command

From repository root, the existing public product routes are now wired through the artifact-only runner:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-20261007/N09-exact-product-delivery-20261007.cjs --check
$env:N09_ROOT_SEND_SIGNAL = 'send-exact-N09-after-qualified-staging-release'
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-20261007/N09-exact-product-delivery-20261007.cjs --send <ROOT-reviewed-gate.json> <exact-gate-sha256>
```

**Do not execute the send command yet.** It is intentionally unable to pass the current frozen email hash with a native JPEG attachment. ROOT must first resolve this concrete approval delta; unchanged WhatsApp text and image stay pinned. No new approval question was sent by this worker.

The gate is ROOT-owned, with target `https://staging.veyviz.com`, the exact root signal above, deployed d022 digest, `expiresAt`, and `sessionCheckpoint` containing a genuine DPAPI path/SHA. Its `receipts` must bind original artifact paths/SHA256 and ROOT-reviewed PASS dispositions for `full38`, `signatures`, `runtimeSmoke`, `authEntry`, `protectedRoutes`, `deployedGuard`, `templateImageHeader`, and `retentionDisposition`. These dispositions must result from actual reviewed evidence; the gate is an admission record and cannot manufacture proof. Meta IMAGE header registration is still unqualified after the retained error-200 denied lookup. Do not repeat that denied lookup.

Designated recipient values remain inherited privately via `N09_EMAIL_RECIPIENT` and `N09_WHATSAPP_RECIPIENT`, and are checked against the original concrete recipient contract without output. No replacement login, identity change, or recipient-policy write occurs during preparation.

The guarded send path is genuine session/IAM readback -> exact synthetic camera/site readback -> named AlertType absence -> POST `/web-api/alert-types` -> effective persisted scope/recipients/severity readback -> POST `/web-api/alerts` -> GET `/web-api/alerts/:id/deliveries`. It uses the frozen timestamp and neutral JPEG. It never calls provider SDKs directly, changes native five-attempt policy, or retries HTTP mutations. A write-intent receipt is persisted before each mutation; missing or failed response stops and requires owner readback before any further action. The exact created policy DELETE inverse is recorded; unrelated records and provider evidence are retained. Native allowed retryable determinate rejections keep their existing budget. Indeterminate acceptance stops; there is no resend command.

## Delivery acceptance contract

1. Record one durable native delivery per approved channel/recipient, actual provider reference, non-test mode, source/tenant binding, acceptance state and native attempt count. An SMTP message id or Meta id proves provider acceptance only.
2. Open the real staging Alerts detail at `/en/alerts?alertId=workflow-owner-20261002-fde507d6-n09-delivery-20261007` using the admitted genuine browser session. Capture the native delivery cards and corresponding GET response; source/UI inspection alone is preparation. Preserve truthful submitted/unknown/failed/delivered labels. No response fulfilling or synthetic callback.
3. Require designated-recipient confirmation for both actual email and WhatsApp, including exact frozen message/date, neutral image/attachment when present, received time, and any duplicate. Store contact values and raw inbox evidence privately; public receipt links only redact/hash them. Human inbox confirmation can establish receipt without inventing an authenticated callback.
4. Only genuine authenticated callback evidence may upgrade native delivery state to delivered/read. Prior runtime had Meta webhook and generic delivery callbacks disabled. Never post a synthetic callback or mark submitted as delivered.
5. ROOT independently qualifies provider refs, UI, recipient confirmations, and test-record retention/inverse evidence before accepting N09. This packet does not close N09 or change the ledger.

`--check` actually passed: approved payload pins, changed email refusal, and indeterminate/unknown acceptance stop; zero network requests. Native preview actually ran once; zero auth, writes, uploads and sends. No services were started, no build/scan/cloud job was launched, no source/context/ledger was edited.
