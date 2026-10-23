# Separate worker execution and exact wake wire proof

The original21 native receipt and independent10 cold receipt remain immutable. This new fixture retains those controls and addresses the two audit limitations: the HTTPS pull previously ran in a coordinator holding both identities, and exact MQTT payload bytes were not separately captured.

`AI06-AI07-native-isolated-worker.cjs` and `AI06-AI07-transport-isolated-worker.cjs` are new clones. `AI06-AI07-isolated-worker.cjs` is a separate controlled external worker child, not a product success adapter. The unchanged native Python connector consumes real broker notices, then sends its actual authenticated loopback envelope to that worker. Only after the worker performs the real mTLS HTTPS owner pull does it return the native HMAC acknowledgement. No dummy Applied acknowledgement is generated.

Worker provisioning has a strict field allowlist: workerCertificate, workerKey, serverCa, relayKeyHex, association and httpsPort. Its explicit environment contains only operating-system runtime paths, with no inherited secret/token/password/connector variables. The worker receives neither connector certificate/key nor a connector file path. The coordinator holds both synthetic identities for provisioning; OS file-access isolation and installed worker software are not certified. Actual HTTPS connector-identity refusal remains an independent control.

The authenticated relay envelopes are restricted to schemaVersion, association, mqttReady, createdAt and nonce. Nine actual relay-body hashes are retained. The actual bridge continues its native schema/publish path. A separate passive mTLS broker subscriber captures two native publication payloads byte-for-byte, at association versions1 and2. Each passes the strict native wake schema, exact assigned topic, and private-key/relay-key/bridge-token absence checks. Captured notices contain no rule, media, URL or credential fields; bytes, SHA and topic are retained in the receipt, without secrets.

Result: `AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json`, EXIT0,23 checks,214 exact source/dist pairs unchanged. Received cursor advances1→2→3→4 through native owner changes. Original duplicate/out-of-order, omitted hint/polling, expired/wrong association, actual broker stop/restart and actual assignment rotation controls remain intact. Broker/courier/worker/TCP/HTTPS/database cleanup completes with zero errors at04:30:35.664Z. Original containers and volume references are unchanged; only the fixture-owned broker and temporary certificates are removed. Retained databases are not dropped.

Independent fresh-process result: `AI06-AI07-isolated-worker-independent-cold-2026-10-03T04-31-11.390Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json`, EXIT0,10 checks: all214 hashes plus four whole Mongo collections and five whole PostgreSQL tables match runtime custody. Four native journal events, two assignment audit rows and native certificates/configuration persist unchanged.

Commands, from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-native-isolated-worker.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-independent-cold.cjs artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json
```

The inherited early refusal-fixture sentence “No MQTT” describes that pre-transport scope; the later transport controls and this actual broker receipt supersede that limitation for local transport only. Original records are not rewritten. Worker configuration **received cursor** is proved; model application, inference accuracy, actual matcher Applied, installed broker ACL provisioning, OS ACL enforcement and staging deployment remain outside the claim.

Capacity1 is separately exercised in `AI-CAPACITY-NATIVE-PROOF.md`: actual two enqueues, bounded leases, expired recovery and cold rows. It is not inferred from notice receipt or configured grant alone.
