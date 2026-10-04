# Native capacity1 proof

The new server-owned Forensics profile capacity1 policy has a runtime proof, separate from the original AI06/AI07 transport receipt. No product code, build output or completed result rows were edited.

`AI-capacity-native.cjs` is a new clone of the frozen native assignment fixture. It commits two declared synthetic initial search/task records through `ForensicsStore.saveSearch`, parses real request schemas, obtains and authorizes the actual persisted DeviceIdentity grant against native Topology, and calls the actual `AiInboxStore` enqueue/claim/lease methods. This tests native owner store ports, not the public machine claim HTTP route or inference.

The first claim requests two slots but leases exactly one; the second returns empty while PostgreSQL has one leased and one queued job. An actual 800ms elapsed lease is reclaimed for the same job at epoch2; stale epoch1 is refused403 with `AI worker lease fenced`. A controlled worker rejection releases capacity, then the second original job is claimed at epoch1 exactly once. Both are rejected at the end; exact enqueue replays return duplicate and no result/application success is fabricated.

Native receipt: `AI-capacity-native-2026-10-03T04-25-06.683Z-59d6eb98-2383-4147-b6ce-955caa1ebbec.json`: EXIT0,17 checks (12 native identity controls plus five capacity groups),169 loaded source/dist pairs unchanged, cleanupErrors0. Retained UUID namespace `wake_59d6eb9823834147b6ce955caa1ebbec` contains two jobs, two searches, two tasks, one coalesced pending notice, zero results.

Fresh-process receipt: `AI-capacity-independent-cold-2026-10-03T04-26-21.365Z-59d6eb98-2383-4147-b6ce-955caa1ebbec.json`: EXIT0,five whole-dataset SHA/count comparisons inside a read-only PostgreSQL transaction. Fixtures are retained; no database is dropped.

The first failure `AI-capacity-native-2026-10-03T04-24-06.391Z-b5d5a300-e454-44bd-8b07-5106765f67e0.json` and `AI-capacity-native-checks-before-stale-status.cjs` retain an incorrect fixture409 expectation. The actual native fenced-lease403 contract was inspected and the after assertion requires the exact403/message, without changing product code.

Commands, from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/AI-capacity-native.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/AI-capacity-independent-cold.cjs artifacts/workflow-recovery-20261001/execution/ai-sync/AI-capacity-native-2026-10-03T04-25-06.683Z-59d6eb98-2383-4147-b6ce-955caa1ebbec.json
```

This proves bounded sequential capacity admission and expired-lease fencing for the actual capacity1 grant. Concurrent multi-replica capacity races, physical inference throughput, public claim-route authentication and worker Applied are separate claims.
