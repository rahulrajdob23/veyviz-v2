# C01/C02 controlled consumer: focused Cloud qualification complete

Status: SOURCE PARTIAL / RUNTIME HOLD. The focused Cloud qualification passed;
no retained standalone runtime package, dependency closure, install, subscriber
start, runtime admission, staging effect or C01/C02 acceptance award is established.
Source reviewed against product
`7ed65672708a1966971cd273b6cfbd2bda2e56a6`.

`consumer.mjs` uses the existing product `mqtt` dependency, maintained compiled
Drawing and measurement schemas, Node HTTPS and atomic POSIX file commits.
`consumer.test.mjs` contains thirteen focused Cloud-only cases for new consumer logic;
these are neither the 18 reference mock cases nor live C01/C02 evidence.

## Effective apply and revision

The maintained `AiConfigurationAppliedRequestSchema` and operator guide permit
a supplier-owned applied revision. No server aggregate revision is required.
The older handoff's aggregate-revision blocker is superseded for this source
by the parent's explicit clarification after source review.

The source parses the scoped published calibration and its
`MeasurementConfigProjectionV2`, checks immutable geometry/binding/rule joins,
and persists those effective objects with the delivered cursor, owner manifest
hash, exact received notice receipt, source sequence and pending ACK. Revision
is `applied-<SHA256(canonical {owner,cursor,configuration})>`; object keys sort
lexically, array ordering is preserved, and effective camera rows sort by
registry. This identifies the actual configuration used by the controlled
processor, not a server-verified hash or an opaque mock projection. The snapshot
is consistent at the owner door; delta publication page boundaries are supplied
by the owner. ACK occurs only after file and directory fsync. An ACK lost during
an outage resends the same pending report. A 410 causes snapshot recovery.

Controlled positions are explicit normalized coordinates in the exact published
calibration source-frame space. The processor applies delivered immutable polygon
geometry and enabled ignore regions to count those positions, preserves binding
revision/hash and rule target revision/hash, and emits the maintained V2 frame.
It saves the frame, its effective revision and controlled-input hash before
posting; each camera's explicit sample ID, monotonic sample sequence and source
time are consumed durably. Re-reading the same positions file cannot create new
event IDs or logical ingests. Conflicting/reused/regressing samples fail closed;
ambiguous intake retries the identical frame. Only accepted/duplicate
outcomes clear it; rejections/conflicts retain it for owner disposition. A pending
frame prevents advancing to a different effective revision.

The runtime entrypoint accepts notices only through actual verified mTLS MQTT,
exact topic/envelope/time/association validation, QoS 1 and non-retained delivery.
HTTPS uses separate service-client custody and current enabled association.
Both certificate SANs are exclusive to the expected owner identity; actual
certificate fingerprints and private-key public material must be distinct, and
each key must match its certificate. Different filesystem paths alone do not
establish distinct custody. There is no stdin notice or arbitrary frame input.

Queued notice expiry is rechecked before attributing configuration apply to MQTT.
An expired unprocessed hint is recorded as ignored, and independent authorized
HTTPS reconciliation can still commit/ACK effective configuration. A valid
notice receipt is preserved with the actual MQTT-attributed commit. Hint TTL is
not configuration lifetime: post-commit ACK retries and legitimate new samples
remain valid under the current HTTPS association and confirmed owner epoch after
the accepted hint expires. Configuration does not become disabled when MQTT
disconnects. MQTT receipt/causal proof remains an independent C01 acceptance gate;
an HTTPS polling commit never fabricates a fresh MQTT notice.

## Deliberate scope and remaining original variants

This source supports person occupancy/queue-depth polygon measurements only,
matching the current scalar runtime capability reported in
`services/analytics/src/services/measurement-v2.service.ts:28`. Enabled
line/dwell/restricted/LPR bindings fail before commit and ACK, rather than being
silently approximated. Applied confidence/track-age/box-area gates filter explicitly
declared controlled observation metadata; missing required metadata stops frame
generation. Controlled
positions already refer to calibrated frame space; this is not a camera capture
or model pipeline and performs no accuracy benchmark. Additional original
variants requiring tracking, counters, dwell or image evidence remain unfinished.
Media capture/upload and readiness are not implemented by this source. The exact
original C01/C02 map at `original133-execution-map.actual.json:19460,19539`
requires shared geometry/two rules and the full connected chain, then lost publish
response/offline/reconnect/duplicate/delayed callback variants. Those rows do not
mandate line/dwell/restricted geometry or an all-disabled detection gate fixture.
The supported scalar kinds follow the current actual evaluator, not a narrowing
of the original acceptance oracle. Unlocated further geometry variants remain
unknown, not assumed covered.

The consumer remains fail-closed for unsupported effective configurations. It
does not establish all original C01/C02 assertions. Actual acceptance still
requires source/runtime/actor joins, MQTT delivery, fetch/apply/ACK, scoped O1
intake and the original business/media/owner readbacks. The code does not award
acceptance for an HTTP 200 or a schema parse.

## Runtime inputs and packaging limits

Runtime arguments are `OWNER-MANIFEST STATE-PATH [CONTROLLED-POSITIONS]`.
No example N100 IDs or certificate paths are supplied. The private owner
manifest must contain `ownerConfirmed:true`, exact tenant/client/device/agent,
installation/session epoch/association version, source instance, broker-approved
MQTT client ID and TLS broker URL, the fixed ingest HTTPS origin and prefix,
separate absolute HTTPS/MQTT CA/certificate/key paths, and 1-4 explicitly approved
camera rows `{registryId,cameraId,siteId,sourceFrameId}`. The manifest is authority
input supplied by the owner, not proof of an actual grant. Startup and every
poll check that it is unchanged; a new epoch requires a reviewed new manifest
and separate state ownership. Broker notices contain no session epoch; the
consumer binds the received notice to the confirmed manifest epoch and rejects
durable state from any other owner/session. Runtime owner must establish that
epoch is current before launch; this source performs no assignment/session write.

Controlled input is a JSON array of camera samples
`{sampleId,sampleSequence,occurredAt,registryId,sourceFrameId,positions:[{x,y,confidence?,trackAgeMs?,boxAreaNorm?},...]}`. No occupancy, binding ID,
rule revision or complete frame can be injected. Updating positions is an
explicit controlled source action, not a business acceptance result.

Run one process per state path in a private pre-existing POSIX directory. Node
20+, built `libs/shared/dist` and `libs/contracts/dist`, and the existing pinned
workspace dependency installation must accompany the source. N100's Node runtime,
package lineage, artifact destination and registration are not proved; no laptop
compiler/dependency bridge or N100 installation is prepared. Private state stores
configuration and exact receipts, so the runtime owner must preserve host ACLs.

Retained owner reads establish absent AI worker assignment and `ai_jobs`, four
original C01 cameras unmapped, and an empty measurement camera allowlist. This
source supplies no permission to change those records. Parent alone owns exact
admission, packaging, Cloud submission, releases and acceptance awards.

## Actual focused Cloud qualification

Parent ran Cloud Build `94ce5cb5-bbf3-4682-8c5c-557290016df2` in `global`,
which completed `SUCCESS` at `2026-10-12T23:15:59.902Z`. All 13 focused checks
passed with zero failures. The job qualified the 117 source leaves, three exact
capsules, maintained shared/contracts build and pinned `mqtt@5.14.1`. It ran:

```
node --test tools/acceptance/original22/c01-controlled-consumer/consumer.test.mjs
```

The command ran in Cloud only. The actual submitted configuration SHA-256 was
`1354efad3cffae3d7fb2feb6709bee6da53eb78239086cb715ea08f932d80098`.
`cloudbuild.qualification.prepared.json` reused the digest-pinned Node toolchain
and immutable 50cd79 archive,
gates unchanged contracts/shared/compiler/dependency leaves, and overlays only
the three new owned source/test/document files with exact byte hashes. Manifests
use checksum-bound gzip/base64 envelopes split into bounded environment entries;
the executable gate remained below the Cloud argument limit. The job built only
shared/contracts, ran the thirteen new cases and generated a narrow source archive
with compiled schemas and dependency provenance. The pinned Node step used its
established `sh` entrypoint and POSIX `-eu` flags. Existing completed reference
mock checks were not repeated. This qualification proves its source/check scope;
it is not native-host or live MQTT/application acceptance.

The actual safe log is
[c01-consumer-94ce5cb5-cloud.actual.log](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261011/acceptance-orchestration-r01/original22-20261012-machine/c01-consumer-94ce5cb5-cloud.actual.log),
SHA-256 `fd2969403835fdaa1b3ce6e3ee8974e36bdce71b2de1efdbcf74103d75b97f53`.

The generated archive SHA-256 was
`aee5bd79023b838ec8f079e9f10f1d576ba8f33a05dbddf7e7b0b1fb6bd5d680`,
but it was **not retained**: configuration artifact retention and the provider's
`artifactManifest` were null. A generated digest does not establish an available
runtime artifact. No standalone runtime/dependency closure exists; packaging
and N100 admission remain HOLD. Do not rerun these completed checks solely to
repair artifact retention. Any later packaging work must reuse this qualified
source/check evidence within its actual scope.

This note was amended after the successful job. The unchanged submitted config
and its checksum-bound capsule preserve the earlier note bytes; this documentation
update changes neither the qualified consumer/test bytes nor the Cloud result.

## Package-only pipeline prepared

`cloudbuild.package.prepared.json` prepares one Cloud-only package job. It reuses
the immutable 50cd79 source archive and 117 unchanged source leaves, and pins the
consumer/test bytes qualified by94ce. The 13 tests and old reference mocks are not
rerun. New packaging inputs are this folder's `package.json`,
`assemble-package.mjs` and `package-import-smoke.mjs`.

After the existing frozen dependency install and minimum shared/contracts build,
the Cloud workspace temporarily adds only this package's importer. An offline
pnpm install reuses the exact existing mqtt5.14.1/shared/contracts dependency set;
`pnpm@9.12.3 deploy --prod` creates its standard portable runtime closure. This is
a Cloud packaging derivative, not a change to the product workspace or lockfile.
The qualified consumer retains its original deep entry path; `libs/shared` and
`libs/contracts` link to the deployed workspace dependencies inside the package.
No whole root dependency store or new dependency is introduced.

The job extracts the resulting versioned archive into a clean Cloud directory and
runs one new offline package-import smoke. It checks containment of all package
links, exact consumer bytes, relative compiled-schema imports and MQTT5.14.1
imports. It performs no broker connection, HTTP request, key/owner-input read or
runtime admission. Provider artifact retention must preserve the archive,
runtime manifest, smoke receipt and SHA256SUMS. After success, the parent must
join the provider artifactManifest's object generations to those SHA-256 values;
prepared retention paths are not a retained-artifact claim.

Version is `0.1.0-c01.94ce5cb5`. The archive contains production dependencies and
requires an existing compatible Linux Node20.10+ runtime; it does not install
Node. Actual N100 Node version, architecture, filesystem behavior and dependency
compatibility remain prerequisites before installation. Launch uses
`node tools/acceptance/original22/c01-controlled-consumer/consumer.mjs OWNER-MANIFEST STATE-PATH [CONTROLLED-POSITIONS]`.
Current registry/device metadata does not prove physical N100 identity, held key
custody or broker readiness. The four original camera mappings, measurement IAM,
ai_jobs/assignment and full live chain remain separate admission/acceptance gaps.
This package preparation changes none of them and gives no C01/C02 award.

The reference ZIP was read directly without extraction/execution:
`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261011/acceptance-orchestration-r01/mqtt-reference-client-20261012/veyviz-ai-sync-engineering-reference.zip`.
Its expected parent-supplied SHA-256 is
`f6f6c769d9b2692b7198022491b4e95077e48967a49900d8312edd1c0f890b6c`.
No reference mock projection or old test run is claimed as real application.
