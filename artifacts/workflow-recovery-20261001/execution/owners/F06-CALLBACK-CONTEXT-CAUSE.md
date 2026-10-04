# F06 callback context cause reproduction

Actual native failure receipt: `F06-callback-context-native-2026-10-03T04-38-13.432Z-c39b8d94-7ade-47ca-a084-53869afc6319.json`. EXIT1 is `reproduced_gap`, not a fixture failure; resources closed with cleanupErrors0. All56 loaded source/dist pairs are unchanged. Five whole native PostgreSQL datasets were compared using a separate read-only connection before evaluating the failing name oracle.

Two synthetic initial source/search/task records are committed through the actual reconciled `ForensicsStore.saveSearch`. The actual TCP controller receives a genuine purpose-bound fixture JWT for the configured callback client; native authentication, correlation validation, transaction and public projection run without a product-response mock. Secondary policy-audit/realtime transport is explicitly unavailable. This cause fixture does not prove external media ownership/decoding or the full F06 browser/report flow.

The valid callback without `personName` stores and returns `personName=108e95f2-d77f-4f34-a300-f0d9543c8098` (its search UUID), although native task/person name remains `Controlled person-omitted`. Both result personId and taskId are correct. A sibling callback carrying its correct explicit name retains that name. Identical callback replay adds no result rows. Whole searches/tasks/results/callbacks/audit rows remain exact on cold read.

The sole production caller of `normalizeForensicsCallbackEvent` is `ForensicsDomainService.ingestCallback` at639/662. It normalizes before loading current search/task. The existing normalizer at callbacks/forensics-callback-event.ts252–263 uses callback.searchId as missing-name context. Known-task `enrichCallbackEvent`990 adds committed request/source snapshots after normalized result names are already nonempty. `applyCallbackEvent`1057 normalizes those already-populated results again, so its proper task context does not replace the wrong UUID. Gateway callback forwarding preserves raw body and purpose; the native TCP controller delegates directly. Unit/smoke helper callers have separate explicit-context fixtures.

Minimum requested lease:

- `services/forensics/src/domains/forensics/forensics.service.ts`, SHA `3cb4b196e71517632442e69e69479eaf70ab8d2801fb4adecfaa25fcd4776ce6`.
- Existing `services/forensics/src/services/forensics.service.spec.ts`, SHA `a3aad510e92cf8e3feb7d67bff15b5159937647832347cadb974553caa54c9cc` (its import targets the actual domain).

Proposed change: the known-task enrichment path normalizes the original validated callback with the authoritative committed task/person and source snapshots. Keep the early raw-event path needed for unknown-search/task rejection audit. Preserve callback identity/dedupe/payload, explicit supplied names, correlation rejection, cancellation locking, monotonic states and public evidence protection. Do not change normalizer schema, Gateway, Web or media owner source. Exact two-file before bytes are retained under `F06-callback-context-source-before/manifest.json`.

Meaningful regression cases: missing optional name gets committed name in event/task/public result; explicit name remains as before; wrong declared person remains refused before writes; duplicate/late callback cardinality and task state unchanged. Then repeat the exact native before fixture after a reviewed fresh build, followed by fuller supported clip/context/report/return-navigation proof. No inference-accuracy claim.

The saved matrix F06 additionally requires correct owned clip/offset, result/job lineage, aggregate outcomes and return navigation. The current small cause receipt proves only native identity/lineage persistence; it does not promote F06. Existing Forensics selected-result UI opens frame/snippet/recording evidence links and displays capturedAt; no new global player/seek/report feature is proposed from that static trace alone.
