# A04 native authority baseline

Current baseline: `A04-owner-authority-connected-native-2026-10-03T00-45-17.452Z-ec36cbaa-c1fa-41d0-ba1b-b7161dca41c6.json`. Native six checks: five pass, public partial-state check fails. All owned resources closed; all 260 loaded source/dist pairs unchanged. Separate fresh-process `A04-independent-cold-2026-10-03T00-46-45.500Z.json` verifies exact whole original rows: one source, zero incident projections, nine secondary copies, two IAM bindings; whole SHA `09d5fcd731ce7a730b8d3b370c6498e157fde6e625b9dc063bb7ad1f4bebdf12`.

The native Gateway uses actual IAM role/binding resolution, Topology, Analytics, and Alerts TCP owners. Synthetic human identity and initial native-schema source records are declared inputs. The missing incident projection is a newly inserted isolated legacy initial input; no existing completed record was modified or deleted. No owner response is fabricated. Secondary Analytics copies remain nonempty nine through every phase.

Observed behavior:

1. Alerts success-empty reports complete zero; public infrastructure returns empty floor/zone arrays rather than copied nine.
2. Native Alerts without a severity selector sees the retained orphan and reports partial, one grouped incident, one detection; independent cold owner agrees.
3. The Gateway's default selector (`critical,high,medium,low,attention`) filters on joined incident severity. Missing projection removes the orphan before facets: complete zero. Gateway then discards completeness/timeBasis/period metadata regardless of its value.
4. Actual owned authoritative listener and both accepted fixture clients closed: reconnect fails; public infrastructure returns readable `application/problem+json` 503, never copied nine. Exact original Mongo rows remain unchanged.

Initial failures remain immutable. Nest `ServerTCP.close()` closes the listener but accepted sockets can continue executing handlers; the initial app-close-only input did not establish an owner outage. Corrected fixture closes its two actual authoritative connections before reconnecting. The first pin manifest omitted 26 native IAM/shared pairs loaded lazily by the immutable helper; these were captured in the failure receipt, preloaded, and added only after exact hashes matched. All original 234 pairs remained unchanged. Required Agent.lastSeen fixture omission and stale shared-contract preflight are also retained.

Minimum proposed endpoint repair (no product changes yet): `services/api-gateway/src/api/analytics/analytics.service.ts` plus adjacent spec. Infrastructure has no public severity selector; omit its redundant all-severity restriction and propagate bounded authoritative completeness, timeBasis, from/to, generatedAt, and metric in the merger. Preserve successful empty arrays and thrown transport errors. This leaves explicit severity-filtered owner queries unchanged; their missing-metadata uncertainty requires a separate bounded owner review if selected.

Source SHA256 anchors:

- Gateway service `27ee161688a59a0fa3900b335034d7c61a76d6d55b868542bb54a5fbf5052963`.
- Gateway spec `19bd0f554825b8945aa1fac8a7eda6f3860fec513895e3ba2ca587941edb035f`.
- Alerts AppService `e525da84bef8f9e73c4d122cd2ef8d26aab89aedeb32cfb0b9c8991c561d2cd3`.
- Alerts incident analytics spec `e08c09531006626268c7c2212c55fae389903b5e0f195b8146bf2bb976fc6de5`.

Runtime command: `rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A04-owner-authority-connected-native.cjs`. Exit 1 currently means the preserved public partial-state defect, not a passing family. No browser, OIDC, mTLS, physical capture coverage, deployment, or provider delivery is claimed. Fixtures are retained; no database cleanup.
