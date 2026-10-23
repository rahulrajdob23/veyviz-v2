# A04 native authority repair proof

Actual after execution: EXIT0, all 14 checks pass. Receipt `A04-owner-authority-after-native-2026-10-03T00-59-50.814Z-fd527f43-4ee2-4ed3-9135-9a8198055938.json` SHA256 `16c408c8bb248fb2486ed3e75845b4d8fd930265ab39f75fbf1c9cc0a4dc5ac7`. All owned apps, clients, and Mongo connections closed. UUID database retained: `a04_owner_fd527f434ee24ed391359a8198055938`.

Native IAM resolves the actual fixture's camera scope. The actual Gateway, Topology, Analytics, and Alerts owners run over dynamic loopback HTTP/TCP against Mongo; no successful product response is mocked.

The original six goldens remain intact:

- Secondary Analytics retained copies remain nonempty nine throughout.
- Authoritative success-empty yields zero floor/zone counts and explicit complete metadata, despite those copies.
- Initial orphan source yields native partial one; cold owner matches.
- Same public infrastructure now yields partial one, `detection_event_time`, exact from/to, grouped metric, and capture timestamp.
- Physically closed owned authoritative listener/connections yields readable HTTP503; no secondary substitution.
- Exact scope, selected period, and whole original source rows remain unchanged by reads.

Eight added native controls use separate-tenant initial schema records. Two known incident projections have persisted medium/high severity; their source rows deliberately contain low severity. A third orphan belongs to a separately selected camera. Medium/high/low/all selectors yield 1/1/0/2 known incidents and detections. The known-only camera scope is complete; including the orphan is partial with identical filtered cardinality, item IDs, category totals, and hourly membership. Each actual TCP response agrees with independently constructed cold owner queries. No original row is modified.

Separate fresh-process proof `A04-after-independent-cold-2026-10-03T01-00-04.693Z.json` SHA256 `1966d259d8f904f451ed8b0538efa9bc02f169eca9a2f984c932e80436886371` verifies original one source / zero incident projections / nine copies / two bindings whole SHA `5fc69a7d3422653cab455073a0acf14436af05da34e2a1aee514abf8c4fa4312` and control three sources / two incidents whole SHA `6e84363a2ef68a9fb35c6a4bd8adf55ec096000f3c056ffc0e3d31e2e896684f`.

Source repair is limited to Gateway Analytics service/spec and Alerts AppService/incident-analytics spec. Gateway omits its redundant default all-severity filter and copies only bounded authoritative metadata. Alerts uses a capped pre-severity uncertainty facet while retaining severity predicates before grouping in every existing count/list/bucket facet. Focused checks: Gateway25 + Alerts15 pass. Root canonical Gateway/Alerts builds pass. All 260 loaded source/dist pairs are fresh and stable; only the reviewed two product source/dist pairs advanced from the baseline. Driver SHA `2b69d5f30ef9d709c6e5b49bcd01e665edec5d2a5f8b3d64928883203ec33c70`; manifest SHA `20a43d7d1927e6d10537abd125242823d04a2ae0637e88ee8e0b4a9eb8684d49`.

Synthetic human identity and isolated initial native records remain declared input seams. The orphan does not prove a current create-path interruption. Capture timestamp is not a completeness watermark. No browser, live OIDC/mTLS, physical capture, deployment, external message, or complete historical coverage is claimed. All baseline failures and source-before bytes remain immutable.

Commands:

`rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A04-owner-authority-after-native.cjs`

`rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A04-after-independent-cold.cjs A04-owner-authority-after-native-2026-10-03T00-59-50.814Z-fd527f43-4ee2-4ed3-9135-9a8198055938.json`
