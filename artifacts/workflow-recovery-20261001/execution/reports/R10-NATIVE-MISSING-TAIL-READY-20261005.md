# R10 native missing tail: prepared, not executed

Source a6ab7377430bbcd76c2ec8d73bbed0eb937b9300 passed57 focused tests after five before-fix contract/checkpoint regressions failed. This packet does not repeat the accepted late-event or R17 workflows. Preparation performed only source reads, file writes and `node --check`; no build, Mongo connection, native runtime or fixture insertion started.

The main helper uses compiled native Alerts domain/controller and existing native ReportsService read/client factory. Telemetry wrappers return native replies unchanged. The native AppService legacy read is called with its real Alert model and native journal service, without a topology/ingest startup. Native responses and source facts are not mocked. Source root may be the isolated worktree or the primary repo after authorized integration; the five approved R10 source-file hashes must match, and selected compiled files must be newer than those sources. A new R10 build receipt is required; the historical R17 build receipt and logs are not overwritten.

The helper copies actual retained tenant-a Reports projection rows into five separate `r10_native_20261005_01_` collections, preserving original tenant, revision, absent contract identity and all row fields. A normal native Reports read must rebuild from a verified advertised v2 snapshot. No historical native v1 projection is invented. A supported v1 terminal journal-page response is obtained from the real native route and deliberately routed to the v2 consumer; the advertised contract must be refused before projection writes.

The retained immutable R17 fault owner is tenant `r17-checkpoint-107d426e-58f0-4989-a9f5-0b2335f97058`: R4, three source rows, missing change revision1, checkpoint `ae83210a-4a75-4537-8875-01ea52a3dc3c`, historical coverage already invalid. Only a new R10 consumer checkpoint is initialized at R0/v2 to represent the already-proved empty-owner epoch. Normal native page consumption must observe the real missing revision and execute snapshot repair to current R4/three nonduplicated facts. This is explicitly a controlled consumer checkpoint input, not retained historical v1 data or a source cursor rewrite.

Two authorized business fixture labels, `r10-snapshot-N-20261005-01` and `r10-snapshot-Nplus1-20261005-01`, hold10000 and10001 compatible synthetic AlertSchema rows. They are inserted into the actual Alerts collection in500-row batches. No Tenancy/IAM record, identity, grant, session, directory record, durable history checkpoint or journal is created for those labels. Native N must return every row with exact independent source equality; native N+1 must return zero facts, overflow/reset true and baseline/coverage refusal. Both fixtures remain intact so fresh cold can perform live N and N+1 native reads, without deletion or replay. The original N native payload is retained locally as EJSON and only counts/hashes are printed.

All original source, owner cursor, v1 journal, legacy projection, catalog and saved report collections are hashed before and after, excluding only these two new fixture labels from Alerts. The original R17 source/history checkpoint and original late-event rows remain exact. Separate R10 projection collections are retained for cold. Failures record the first stage plus committed batch counts; there is no retry, restore, delete, reseed or prefix recreation. A repeated main is refused after an existing receipt or fixture prefix. Cleanup closes the single native server/client and Mongo connection; the original Mongo51469 is preserved.

Only after the coordinator grants the serial build lease, use the existing canonical command with existing dependencies, in each selected source-root service directory. Run Alerts then Reports, separately, with `NODE_OPTIONS=--max-old-space-size=768`:

```powershell
node --max-old-space-size=768 E:/vw/veyviz-mobile-app-v2/node_modules/@nestjs/cli/bin/nest.js build
```

Capture actual exit0 for both in a new `R10-canonical-build-20261005.json` receipt containing `sourceRoot`, actual `commit`, `completed: true`, and ordered `services: [{service:'alerts',exitCode:0,log:'actual-log-path'}, {service:'reports',exitCode:0,log:'actual-log-path'}]`. A failed build must retain `completed: false` and its actual exit; never fill successful results in advance. The parent can provide its actual new build receipt via `R10_BUILD_RECEIPT`.

After successful canonical builds and a separate runtime lease, use the inherited existing internal token privately; do not put its value in commands or receipts. From the primary repo:

```powershell
$env:R10_SOURCE_ROOT='E:/vw/veyviz-mobile-app-v2'
$env:R10_BUILD_RECEIPT='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R10-canonical-build-20261005.json'
$env:R10_NATIVE_ADMISSION='granted'
node --max-old-space-size=768 artifacts/workflow-recovery-20261001/execution/reports/R10-native-missing-tail.cjs
```

Only after main exits0 with cleanup confirmed, use a fresh process:

```powershell
node --max-old-space-size=768 artifacts/workflow-recovery-20261001/execution/reports/R10-native-missing-tail-cold.cjs E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R10-native-missing-tail-main-20261005-01.json
```

Both have fresh1536MiB host admission and sampled850MiB owned RSS refusal. Main deadline180s; cold90s. A watchdog/RSS emergency exit explicitly leaves cleanup unconfirmed for coordinator cleanup. Cold starts no server, performs no fixture/model initialization writes, and uses the actual compiled owner/projection methods with independently reconstructed raw-source count oracles; it is not a second authenticated TCP-route proof. Native main TCP proves the advertised API contract; cold proves persistence and fresh native-reader behavior. R10 family qualification remains with the parent after actual execution.
