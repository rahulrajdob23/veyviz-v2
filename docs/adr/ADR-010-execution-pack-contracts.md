# ADR-010: Execution pack compatibility contract

Status: accepted contract freeze `C1-20261102-v1`; no runtime acceptance.
Baseline: `963d39125aa84033b247e4365d53c5e5b38c3370`.
Authority: `docs/veyviz-packs/prompts/START.txt`, controls/RUN.md and controls/ACCEPTANCE.md.
Extends ADR-009. Runtime capability remains the intersection of deployed implementations,
effective flags, issued configuration and current authorization; this document enables nothing.

## Existing contracts retained

`libs/shared/src/domain/measurement-v2.ts` remains the frame authority, with
`measurement-v2-flags.ts` providing unchanged defaults. Schema version 2 retains eventId,
sourceInstanceId, sequence, occurredAt, emittedAt, registryId, calibrationVersion, deliveryMode,
observations and optional execution correlation. The authenticated tenant is authoritative;
an omitted body tenant is valid and a different body tenant is refused. No body identity grants access.
Topology resolves canonical registry camera, site, geometry, binding and rule revisions.
Display camera aliases never replace registryId in state identity.

Keep frame <=256 KiB, <=128 observations, batch <=100 frames and <=5 MiB,
future skew <=120 seconds, replay age <=24 hours, <=16 predicates and existing projection
limits. Report grouping is bounded by an immutable tenant/site/period/configuration freeze;
E2 owns implementation and must use existing bounded report contracts rather than inventing
an unbounded measurement batch. Assignment/generation fencing is a D1 additive capability,
not a field current strict frame parsers silently accept.

Analytics alone commits inbox, current state, exact counters, history and episode/outbox effects.
HTTP and scoped Redis adapt into that authority; no transport maintains a second business writer.
Same immutable event/content is a duplicate, same immutable event/different content is a conflict.
Do not rewrite historical hashes, receipt identities or committed source facts during upgrades.
An ACK means the matching durable item outcome, never mere transport arrival. Accepted, duplicate,
conflict and rejected retain their existing vocabulary and reasons. Retry unavailable/429/503 with
bounded backoff and the unchanged item identity. Do not retry a 409 with changed facts under that ID;
distinguish typed configuration refresh from content conflict. Mixed batches retain per-item results.

Occurrence time and receipt time stay distinct. Sequence/progress belongs to the authorized logical
producer and assignment; a source restart records discontinuity, never resets exact counts silently.
Old/history-only or blocked handover observations cannot advance the current view. D4 adds a
transactional list of actually advanced bindings; until both writer and relay support it, U1 keeps
the conservative old-row filter. Unknown, stale, unconfigured and observed zero remain distinct.
Never draw through an omitted gap. Existing history limit=1 and <=500-point contracts remain;
overflow must declare narrower coverage using the existing coverage fields, or require negotiated
version before adding a richer response. No client gets an undocumented new wire shape.

## First-wave seams and rolling order

I1 owns Analytics episode models/writer/outbox and Alerts episode consumer. New state scope is
tenantId + registryId + stable ruleId. New deterministic episode/source identities include registryId.
Observe/close gain optional registryId in their existing DTOs; consumers deploy before producers.
When absent, resolve only from a unique committed owner opening with verified provenance. Refuse
mismatch; quarantine unresolved or ambiguous records without notification. Existing receipts/hashes
retain their old verification path. Read compatible legacy records, never infer camera from a label.
Retain the old restrictive index until compatible writers are fenced, old envelopes drained and
dry-run/backfill/backup/uniqueness proof exists. After two cameras have active episodes, rollback
keeps compatible readers and new supporting indexes; disable admission or forward-repair rather
than recreating an incompatible old index or merging evidence.

U1 exclusively owns Analytics dashboard-change-relay and site-estimate-history-reader plus tests.
It accepts omitted repeated tenant only after payload validation and persisted tenant authority.
It preserves zero transitions, recovery, gap boundaries and deterministic whole-interval selection.
Write-time transition retention belongs to the I1/D1/D2/D4 writer lease chain and is a separate
handoff, not permission for U1 to edit that writer. UI history rendering belongs to U3.

U5 exclusively owns Signaling media-readiness/live-projection and Gateway Live inventory plus
directly necessary source/client paging files reserved by root. Raw untrusted path cap stays 1,000.
Authorized validated <=1,000 camera rows may expand to <=3,000 canonical paths. MediaMTX scanning
must be bounded and tenant-intersected; unscanned or failed control is unknown, never false offline.
Inventory >1,000 uses authorized continuation. Badge reads cannot delay first useful inventory.
Real selected-stream first frame and inventory cardinality remain different acceptance assertions.

## Later additive capabilities and ownership

Topology owns named location, applied revisions, assignment and generation; D1/E3 publish readiness
only for actually qualified detector/job/cadence/calibration combinations. External classified alerts
require canonical type + registry camera + immutable evidence and trusted tenant before adaptation;
they cannot fabricate numeric/multi-binding evidence. D2 owns the canonical adapter and transport
conformance. I2 owns type/metric meaning; I3 owns policy revision, continuity, triggering observation,
actionable occurrence and related situations; I4 owns recipient/channel dispatch intents keyed to
that occurrence. Source incidents retain identities when related. Group-open and matching occurrence
dedupe for one recipient/channel; arrival, read and acknowledgment remain distinct facts.

Use existing typed incident change/history contracts under libs/contracts and existing mobile fact
boundary; root reserves shared schemas, exports, registrations, permissions and translations.
Store-only, rule evaluation and communications remain independently gated. V1 stays readable.
Additive optional fields deploy consumer-first; strict schemas require an explicit version or updated
consumer, not an assumption that new fields are harmless. No dual side effects. Shared integration
hunks require file, symbol, precondition, postcondition and affected callers/tests.

Producer handover status: WAITING_FOR_EXTERNAL. Authorized API host is
https://ingest-staging.veyviz.com; route declarations remain in
services/api-gateway/src/api/topology/ai-rule-measurements.controller.ts. The existing V2 frame door
is POST /api/topology/measurement-frames/v2 under the ingest routing prefix; confirm live prefix,
grant and complete sample receipt before giving a supplier runnable instructions. Redis uses the
publisher-scoped key authorized by lifecycle, never a raw global stream. No credential, active
publisher grant, stream authorization or supplier repository is inferred. Old guides remain historic
where they describe direct/global stream writes. D1/D2 must supply actual current grant/capability,
sample frame/ACK and 409/429/503 conformance fixtures through the existing private handover.

## Frozen oracles and evidence

Use the original scenario-vectors.json cases I1-registry-isolation, U1-history and U5-live without
weakening them. Tests run in Cloud Build; visible journeys use genuine staging actors. Missing
camera/grant/provider/phone evidence stays blocked, never replaced by mocks or old receipt awards.
Proposed SLOs in controls/ACCEPTANCE.md remain unsigned until actual fixture/hardware/profile,
sample count, RPO/RTO and recovery budget are recorded; stricter signed original oracles prevail.
Fifty timed publications and ten first-attempt cold sessions cannot be replaced by retries or averages.
Final full campaign waits for every required feature deployment and feature acceptance.

## C1-D1-assignment-v1

Device Identity retains credential, installation, grant and session-epoch authority. A measurement
assignment has immutable sorted unique binding membership (at most 128), tenantId, registryId and
assignmentId. One positive safe-integer workGeneration identifies the entire configured bundle.
Changing membership requires explicit configuration reconciliation; an overlapping or partially
matching bundle is refused. Grant uses expectedGeneration zero only for a never-assigned complete
bundle. Expired/revoked assignments retain their generation; reactivation uses takeover with CAS
on that retained generation, never a reset. Renew compares the exact holder/bundle and retains its
generation while installing a new acknowledged expiry event. Takeover, revoke and expire advance
the generation; expire checks the server clock. No caller-selected generation or Forensics purpose
grants measurement authority.

The trusted execution context is separate from the original strict V2 frame and immutable hash:
assignmentId, workGeneration, publisherId, installationRef, sessionEpoch, measurementBindingIds,
sourceInstanceId and expiresAt. Device Identity issues it from persisted current grants. Proposed
token-checked commands are device_identity.ai-work.resolve.v1, transition.v1 and acknowledge.v1;
Analytics owns analytics.measurement-work.fence.install.v1. Payloads carry authorized tenant and
canonical registry camera. Transition requires commandId and expectedGeneration; fence installation
requires authorityEventId, immutable payloadHash and complete desired holder/state.

Analytics writes each matching unexpired fence row inside the same transaction as the frame,
serializing old writes with takeover and withdrawal. ACK follows commit and identifies authority
event, hash, complete binding set, effective generation and active/revoked state. Device Identity
activates a new holder only after that exact ACK; a coalesced runtime-projection ACK is insufficient.
Lost, partial or stale ACK remains pending and idempotently redrives the same authority event.
Revocation exposure lasts until writer fence ACK or the previous bounded lease expiry, including
queued inputs; do not claim instantaneous revoke from an earlier authorization read.

Readiness records trusted assignment, generation, binding membership, variant and applied revision
independently. A legacy receipt with no assignment cannot confirm all current workers. Reduce to
latest valid applied receipt per authorized camera/assignment/variant before bounding results,
with deterministic tie-breaking; requested, applied, producer-started and first valid sample remain
different facts. Additive schemas and compatible readers deploy before activation. No live grant,
index migration, takeover, lease extension or runtime capability is issued by this contract.

The complete camera snapshot supports all 256 current published bindings, independently of the
128-binding assignment/frame bound. It covers every requested binding exactly once, including
missing, pending, revoked, expired and unavailable assignments. Only an active, fully matching
writer ACK may carry readiness authority. An authoritative empty configured set remains managed;
missing every worker never enables legacy-receipt fallback.

## C1-I2-queue-provenance-v1

The existing committed Alerts feed may add optional queueProvenance version 1, status, receivedAt,
cameraName and agentId. Provenance carries verified_queue or unknown, a reason, immutable rule ID
and revision, geometry and binding ID, measurement kind/value and evidenceSource (legacy_marker or
matched_predicate). Only validated committed owner facts establish classification. An untrusted
payload, custom type label, observed-but-unmatched compound predicate or absent proof remains
unknown. D4 retains matched-predicate emission ownership; this contract enables no unsupported
classification. I2 consumes supported legacy facts and the additive seam without claiming its
complete V2 fixture until that producer evidence exists.

Queue lifecycle/provenance uses the explicit sibling sub-contract alerts.incidents.queue.v1:
queueContractVersion with queueBefore/queueAfter on committed journal entries and queueDetections
on pinned snapshots. Original v2 detection facts and their history certification remain unchanged;
that certificate does not attest the new queue fields. Missing queue metadata requires bounded
rebuild or unavailable quality, never inferred classification or timestamps. Original incident
firstSeenAt remains the interval authority across source corrections and deletion. Generic new
alerts cannot mint verified queue provenance from type labels or supplied rule payloads. Historical
compatibility is separate; live V1 restoration needs authenticated owner purpose or committed
receipt readback, which a shared token and a new command name alone do not establish.

Analytics owns the queue projection and its durable cursor. Catch-up and rebuild use the existing
authorized Alerts journal/pinned snapshot and watermark, never a foreign database. Preserve original
source identities, event-time mapping, camera authorization and historical fallback. Projection
collection activation requires authority, purge and index registration together. Root applies the
exact shared schemas/registrations once; static preparation does not pass I1's live dependency.

## C1-I5-response-v1

Ledger task lifecycle is distinct from incident severity: assigned, accepted, attended, resolved,
independently verified, or explicitly reopened. Acceptance never closes a task. Tenant-approved
policy supplies allowed roles/evidence kinds and attendance timing; absent policy fails closed.
Assignment retains its policy revision and server-derived deadline. A changed or withdrawn policy
requires explicit reconciliation. Due processing selects current-policy work in bounded batches,
retains older tasks, and fences settings and task version in the same owner transaction before
writing one `operations.ledger.action.overdue.v1` fact per task cycle. Its fields bind tenant, event,
camera, task cycle/version, due time and occurrence time. Outbound facts cannot enter the inbound
Ledger replay. I3 consumes overdue facts for response policy; Ledger does not duplicate that engine.

Versioned human actions require commandId and expectedVersion. Legacy actions remain compatible
but mutation and audit are atomic and invisible targets produce no successful audit. Replays recheck
current actor/camera scope before returning retained receipts. Gateway stamps the verified human
actor after the client body; a machine identity cannot become that actor. Source code and due facts
alone do not establish actual supervision, attendance or downstream receipt.

## C1-E1-provider-unknown-v1

Persist the logical operation before external submission. A lost response or recovered processing
claim cannot establish refusal: hold unknown acceptance without an automatic or manual re-POST of
that operation until authoritative provider reconciliation/disposition. An independent new search
has a different logical identity and remains distinct. Established idempotent AI Inbox replay stays
separate. No unsupported provider status endpoint, receipt or DVR capability is inferred.

Owner-projected `canRetry` is an additive structural capability, not authorization. It uses the same
tenant/search/affected-person fence as the action; the transaction still rechecks current authority.
Clients show Retry only for an affirmative capability. Missing capability fails closed. Recorded
media remains behind authenticated Product proxy/Range routes; browser signed reads stay disabled.


### D1 and E2 additive caller contracts — 2 November

D1 preserves strict measurement frame/hash/legacy receipt shapes. The bounded canonical `X-Veyviz-Measurement-Work` header is a claim; mTLS stamps tenant/publisher, and Device Identity freshly resolves exact immutable membership, generation, installation/session/source before the Analytics fence is used. Missing claims require explicit legacy authorization for bindings with no retained assignment history. Complete readiness snapshots and `view=assignments-v1` carry assignment state separately; the default DTO remains compatible. No current commercial entitlement is inferred from tenant modules, machine purpose or runtime capability. Acquisition remains unavailable until its genuine per-camera mapping/read contract is established; execution withdrawal also requires that reader.

E2 Gateway stamps current canonical camera/actor authority separately from strict public input. Reports intersects both named/all-site inventory, reauthorizes saved facts and suppresses aggregates without camera-scoped contracts. Existing `reports.template_data` accepts the bounded generation-request union from `report-generation-scope.ts`; public queue/read routes cannot supply authority or aliases. Exact-watermark cuts capture only at the available revision, persist with the request transaction, and never substitute later incident facts. Reattachment and background assembly refresh authority; completion requires the persisted frozen cut receipt. Both background and queue activation remain explicit, disabled by default. Source contracts do not establish deployment, feature acceptance or an original-family pass.
