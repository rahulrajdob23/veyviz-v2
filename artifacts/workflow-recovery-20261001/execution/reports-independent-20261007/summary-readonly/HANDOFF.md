# One saved-summary read — prepared, not executed

Source `export-row-summary.cjs`: 4,703 bytes; SHA256 `930add469f099c98af9cc4c04e82fe0307cb2add75732cb6161a745113315014`. Reuses the existing exact export's native Mongo connection/options and memory accounting. `node --check` passed; no SDK loaded, connection created or query executed during preparation.

Command, working directory `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy "C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe" --max-old-space-size=128 artifacts/workflow-recovery-20261001/execution/reports-independent-20261007/summary-readonly/export-row-summary.cjs --root98995-terminal-exclusive-lease
```

Exactly one `findOne`, database `workflow_w06_26ad8a1446c443b1aafeb17999870e63`, collection `reportRuns`:

```json
{"filter":{"tenantId":"f06-8c48a3cf","reportRunId":"RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906"},"projection":{"_id":0,"tenantId":1,"reportRunId":1,"summary":1,"artifact.sha256":1,"snapshot.summaryValidation":1},"maxTimeMS":3000}
```

Verifies the retained artifact SHA `db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768`. Exact saved string becomes `retained-row-summary.txt`, with UTF-8 byte count/hash in the receipt; its hash is unknown until execution. An absent field is reported explicitly, with no invented fallback. Summary contents are not printed.

Pool1/direct connection; SDK/client incremental RSS cap50MiB, heap128MiB, payload2MiB, free floor3072MiB. Client close is awaited and its actual outcome recorded. Zero database writes, auth, renderer, service, delivery or acceptance actions. Existing render packet remains immutable.

**Dependency hold: ROOT98995 terminal, fresh >=3072MiB RAM and exclusive local lease.** After this packet is saved, artifact-writer hold acknowledged for ROOT's incremental evidence commit/push. No further writes or scans until ROOT releases that hold.
