# Reports history labels and source-read repair — in progress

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

Web, Reports and Recordings images have built successfully. The first executable check exposed a packet mistake: the pinned Node builder had `sh`, while the packet requested `bash`; no product assertion ran. Equivalent queued checks were cancelled and failure originals retained. Astra reviewed the complete commands, required POSIX shell use throughout, and identified the existing successful real-locale Web Jest configuration to reuse. Accepted image builds are not repeated.

Checks, assembled-capsule qualification, staging rollout and fresh browser/PDF/source comparisons remain pending. No new acceptance pass or staging deployment is claimed in this in-progress record.

Private originals and metadata are retained under `artifacts/reports-partial-warnings-20261024/` and the matching private release-evidence prefix. No connector-bundle access, peer-policy restoration, camera permission, SMTP, DNS or secret-payload change is authorized or performed by this task.
