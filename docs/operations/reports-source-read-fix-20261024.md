# Reports history labels and source-read repair — complete, staging 208

This task fixes aggregate Reports history labels and distinguishes read failures from genuinely incomplete retained facts. It does not close the broader Reports acceptance programme.

## Confirmed causes

- History treated the literal aggregate scope `all` as a physical site identifier. The row now uses the existing localized “All authorized sites” label. Concrete sites still require a current authorized name; missing, stale and unknown names remain unavailable.
- Cloud Build `499e9726-8537-4a1e-b3b0-a56a8e49be5c` performed six read-only calls from the actual staging Reports pod. LPR, Watchlist and Recordings rejected aggregate scope, while the same tenant, camera and interval succeeded for the physical site. These were failed reads, not evidence that records were absent.
- The shared owner resolver only enumerated one physical site. Aggregate reads now enumerate trusted tenant topology, canonicalize the requested and allowed cameras, and retain physical camera/site pairs. LPR queries those pairs once, preserving distinct actors and tenant-wide policy inventory. Recordings queries and validates the same pairs. Watchlist reuses the resolver and retains its single tenant-wide profile inventory.
- Aggregate forecast called a schema that explicitly permits only physical sites; it failed before any history RPC. Aggregate verified people counts were deliberately not requested from the single-site Analytics contract. Both remain unavailable with explicit single-site explanations; neither is represented as missing data or a service outage.

## Warnings which must remain honest

- Retained notification, vehicle, Watchlist and recording history does not certify complete historical coverage. Empty retained records do not prove a complete zero.
- The inspected Forensics owner returned no retained searches for the chosen interval. Its partial coverage status does not mean its read failed.
- The test camera has no health observation. It is unreported, not proven offline; no historical uptime can be inferred.
- Object metadata cannot prove decoded recording playback. Missing immutable policy observations cannot establish historical policy hits.

## Source and release boundaries

Product fix `7cf2c5c77` is preserved on `codex/reports-source-reads-20261024`. Image inputs are isolated from their actual deployed source closures: Web `2db9af626e`, Reports `b0311c21ba`, LPR `ea2d189a33`, Recordings `af0c23f14e`, Watchlist `d582671159`. LPR's native source required three exact archive restorations before applying the repair; it is not falsely attributed to an exact historical Git commit.

The existing guarded deployment route has one finite five-image selection covering six container slots, with all 36 controllers and unrelated workloads/settings preserved. Astra reviewed the alternative, isolated Reports patch and guard boundary. Original check requests rejected for an unused substitution produced no acceptance evidence; corrected packets audit substitution references. Already accepted image builds are reused.

All five images built successfully and were reused. Final Cloud checks passed 417 Jest assertions across 22 suites, plus 16 shared-owner case executions across the four affected source closures, with no skipped required cases. Assembled release-control qualification `2f577862-2896-41e5-8cad-d5232f4604da` passed 142 Python and 566 Node cases. The first executable check had requested unavailable `bash`; corrected packets use the pinned builder's supported `sh` and the previously successful real-locale Web configuration. Failed and cancelled originals remain retained.

An Asia temporary Cloud Build worker quota rejected the qualification request before execution. Astra verified the established global route; the same immutable qualification request passed there. This did not change Terraform, cluster sizing or application infrastructure.

## Actual staging results — revision 208

Canonical release `7866020c-4c7b-4809-bd37-adeb2443a877` succeeded: one Helm upgrade from 207 to 208, changing Web, Reports, LPR, Watchlist and Recordings in their six intended container slots. Post-deploy capture `86db7250-9005-4a29-a27e-accad0f6f245` and runtime smoke `66191170-6733-4d4a-b1da-e97b0a7f90f3` succeeded; smoke passed all five checks.

Actual authenticated realmtesting browser verification:

- Aggregate history rows display “All authorized sites”; the owned concrete site displays “Device Setup Proof”.
- Load summary and manual generation returned 201. Fresh saved report `RPT-realmtesti-IDEM-b604c0f2edd56b7671c6cea2` and its preview returned the same saved scope, camera and frozen interval.
- Original PDF downloaded with `%PDF-` signature, 999626 bytes and SHA-256 `1c9feaa38648aee6c0ca9487d4c90cfc3bccff1af0f024b2ecce5eafb7e23931`, exactly matching history. “Check PDF access” succeeded; downloading again produced the same hash.
- Existing 207 aggregate PDF remained 706421 bytes / SHA-256 `ead989c2c43db4ae0ed1af3488afa6efaf32c4b0ab246fa3213b3577477f4cfe`. Existing authorized concrete-site PDF still downloaded successfully.
- Same-session foreign-site camera request returned 403; known foreign-tenant PDF and older untrusted aggregate PDF returned 404. No access grants or permission changes were made.
- The report shows actual owner facts instead of generic read failures for LPR, Watchlist and Recordings. Forecast and verified people-count sections explain the selected-site limitation explicitly.

Independent read-only probe `31ced8c8-a6c3-41df-b11a-0c441a897209` succeeded against that exact frozen report scope and interval. All six aggregate/physical-site responses were schema-valid; three foreign-camera requests were rejected. Internal masked RPC errors are not treated as standalone authorization proof; public negative tests above provide that evidence. Owner figures agree with the saved report: zero retained visits/decisions/matches/indexed segments, zero current policies/profiles, and 3600000 ms recording gaps for the single scoped camera. Those zeros do not certify complete historical coverage.

Final independent preservation comparison `1cf6e9fd-5e97-4bc2-9ed7-08588cf83923` succeeded: exactly one 207-to-208 Helm upgrade; only the five intended image values and six container slots changed; all 36 controller identities, 36 service accounts, 48 network policies, 35 CSI configurations, HPA, ACL bytes, hooks and chart semantics were preserved. Full rendered manifests match after normalizing those six image changes. ConfigMap differences are limited to the two expected runtime reconciliation timestamps. Exact native source/image/hash bindings and all five smoke results passed.

The first read-only comparison `6e82d12c-24de-49be-86f9-0244e6af1976` failed before assertions because the SDK's obsolete YAML module shadowed the modern parser. Astra identified the root cause. The corrected packet used the already qualified pinned Python image and isolated version-pinned modern PyYAML, recorded its import provenance and retained stderr/stdout. All comparison assertions and original bindings stayed unchanged. No second deployment, image rebuild or recapture occurred. The PyYAML wheel is version pinned, not independently archive-hash pinned.

## Coverage and preservation limits

This is a focused defect repair, not closure of all Reports families or the 133-family programme. Current runtime smoke and manual authenticated browser checks ran; the full automated auth-entry/protected-route browser suites and accessibility matrix were not rerun. Missing historical coverage remains honestly labelled. Aggregate forecasting and verified people counts remain single-site capabilities.

Peer-policy revert `f78a9b5ff` and HD fix `dc5a3b7a5` remain ancestors; removed peer-policy modules remain absent. No Terraform change, connector-bundle access, mobile checkout change, camera permission, SMTP, DNS, traffic or secret-payload change was performed.

Private originals and metadata are retained under `artifacts/reports-partial-warnings-20261024/` and the matching private release-evidence prefix. No connector-bundle access, peer-policy restoration, camera permission, SMTP, DNS or secret-payload change is authorized or performed by this task.

The [sanitized receipt](./reports-source-read-fix-20261024.actual.json) contains native build IDs, scope, PDF hashes, browser results and preservation proof. Curated browser evidence is retained at `gs://veyviz-staging-release-evidence/reports-partial-warnings-20261024/private/browser208/`. The final comparator originals are under the same private root's `post208-comparison/1cf6e9fd-5e97-4bc2-9ed7-08588cf83923/final208/`.

Redeploy narrowly using the existing canonical wrapper and the five isolated source pins above, obtaining a fresh baseline, evidence joins and lease; do not reuse the expired release request. Baseline 207 values and image digests are retained in the private comparison originals for an explicitly authorized rollback. Do not alter Terraform or restore the reverted peer-policy code.
