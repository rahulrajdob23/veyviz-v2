# Repeated deployment-checker failures: cause and correction

## Root cause

Independent Gate application fixes were combined with controller ownership,
mobile singleton/HPA and notification preparation changes. The release checker
then attempted to predict Helm and Kubernetes transformations for that combined
scope. Its constructed fixtures repeated those predictions instead of exposing
them to a real rendered chart and actual API responses early enough.

The resulting failures were not evidence that each Gate application fix was
broken. They showed that the release process had acquired a second, incomplete
implementation of deployment semantics. Fixing each last assertion retained the
architecture that generated the next failure.

## Observed examples

| Attempt | Actual disagreement | Correct boundary |
| --- | --- | --- |
| R8 | Controller generation/timestamps differed from an old snapshot while protected state was unchanged. | Capture a fresh attempt baseline; protect ownership and configuration without requiring clocks to remain frozen. |
| R10 | Raw chart omitted `replicas`; the checker required the live value `1` there. | Chart omission and an API-defaulted live value are different valid representations. |
| R11 | Raw chart emitted `rollingUpdate: null` to remove a field; the checker expected the live object, where the field is absent. | Preserve the deletion instruction in chart intent; check its actual admitted result separately. |
| First narrowed Gate attempt | A newly added guard required historical request generation `698`; a selected actual read proved valid generation `700`, with the same mode, targets and controller. | The controller owns request data. Prove the upgrade does not write or take ownership of that data; do not freeze a historical counter. |
| Second narrowed Gate attempt | JS admission passed, but a second Go historical matcher rejected six objects against its older rules. | Apply one ownership policy across consumers; retain actual field differences when refusing admission. |
| Third narrowed Gate attempt | All 271 fresh baseline rows and earlier ownership checks passed. Seven generated request bodies were identical to the frozen archive bodies except for one final LF, so comparing their raw hashes refused every request before those seven API checks ran. | Verify the archive's exact pinned bytes separately from the generated wire body. Accept only the proved exact-one-LF writer boundary; bind the actual submitted-body digest and retain the seven real API/response checks. |
| Fourth narrowed Gate attempt | All seven request comparisons and actual API calls passed; five responses passed. Controller response 200 used server second precision against a nanosecond lower bound. HPA 215 kept the same resource quantity but transferred managed-field ownership on a formatting-only update. | Compare clocks at documented server precision. For 215, render the already-admitted canonical quantity so the actual generated patch is exactly `{}`; retain the strict unchanged-content/ownership oracle rather than exempting the transfer. |

R11 stopped before Helm was dispatched. None of these failed attempts proves a
successful rollout or Gate acceptance.

The third narrowed attempt was Cloud Build
`bcb1b23a-bb72-4437-96d8-1938c3c91745`, failed at 14:40:18 UTC before Helm.
Its retained archive contains both versions of all seven request bodies. These
are deployment updates of multiple kinds, including the controller Deployment;
calling all seven NetworkPolicies was an inaccurate initial label, corrected by
source and retained-request inspection. Parsed content has no field difference.
The correction must cover the seven-request probe and ordered/fallback consumers,
with actual retained positive cases and closed negative cases. No additional
staging capture is needed to establish this cause. A source fix is still pending
Cloud qualification and rollout proof.

The fourth attempt, `667c9b00-1e43-436d-85b2-420a6ec3c5ae`, failed at
15:04:09 UTC before Helm. Its final seven API responses and all 69 ordered API
requests are retained. Controller 200 passed the full ordered response check;
HPA 215 was the only ordered failure. The precise clock defect supersedes an
earlier hypothesis about two expected-state builders. The HPA guard correctly
refused an unintended ownership effect: `1024Mi` and `1Gi` denote the same
quantity, but a real update still changed managed fields. The selected fix
changes only 215's declared source representation and binds a prospective empty
request, with a real server check requiring full content and ownership unchanged.
Historical failed pins remain historical failures. Source, probe, ordered checks
and follow-on notification configuration must consume consistent quantity rules;
the notification phase retains any separately declared HPA intent. These fixes
are being implemented and have not yet established a successful rollout.

## Immediate release correction

Use the existing release owner and canonical Cloud/Helm runner with only the
qualified Gateway, Alerts and Analytics images plus Topology's explicit Analytics
host/port and configuration checksum. Include the already-qualified runtime
configuration controller fix because retained actual state proves its existing
`enforce` request targets the three repaired ConfigMaps: the old writer replaces
their ownership metadata even when their data is unchanged. Without fixing that
writer, the repair is not durable. Preserve the unrelated MQTT image, mobile
Deployment/HPA settings and notification state.

Keep the demonstrated shared Service/five-NetworkPolicy apply corrections. The
three generated ConfigMaps and the request ConfigMap need four explicitly scoped
metadata restorations. The later retained six-object read established the
request object's lost labels/annotations; it must not be concealed inside a data
projection. Bind the current `enforce` request and targets in preflight. Reducing
business scope does not by itself remove those shared chart hazards.

Do not add inventory batching, another deployment framework or a competing
release. Reuse unchanged image qualification and retained evidence.

## Permanent, reproducible procedure

1. Bind the actual current release/chart/values and qualified image digests.
   Declare the exact intended changes before rendering.
2. Compare raw baseline and target renders, preserving omission, deletion
   tombstones, hooks and duplicate multiplicities. Reject every undeclared delta.
3. Use actual API-server dry-run responses for the demonstrated hazardous Helm
   updates. Helm `--dry-run=server` alone does not exercise every update patch.
   Check protected properties and intended changes rather than guessing complete
   server-defaulted objects.
4. Capture current live ownership/configuration before effects. Distinguish
   controller bookkeeping from protected settings; never globally discard
   metadata, nulls, labels, Secrets or unrelated specifications.
5. Run the canonical waited Helm release. Verify convergence, actual image
   digests and protected-state preservation, then perform the Gate product tests.
6. Retain one sanitized real baseline render, target render and corresponding API
   responses as a regression fixture for the existing checker. Exercise omission,
   deletion and admitted-state boundaries, plus negative mutations of an
   unrelated image, environment value, specification and ownership. Run server
   checks in Cloud Build. Constructed helper fixtures alone are insufficient.
7. Emit an exact failure stage even when validation fails before creating its
   normal receipt. Reuse successful checks only while their consumed inputs are
   unchanged.

The representation problem can recur if those boundaries are mixed again. It is
not an unavoidable failure on every deployment. A diagnosis or corrected helper
alone does not prove the permanent procedure works: retain the changed checker's
Cloud result and the actual rollout result with the release evidence.

### Separate upload transport failure

After the checker correction was frozen, the local Cloud SDK upload stalled.
The owner measured an IPv6 timeout and a prompt IPv4 response, then used bounded
authenticated IPv4 access to reconcile the exact destination. The existing
3,556,816-byte object matched its provider checksum and complete byte readback;
it was preserved rather than overwritten. This is transport evidence, not a
deployment or Gate result.

Use a finite transport deadline and retain the operation outcome. After an
unknown upload outcome, inspect the exact object and verify bytes/generation
before retrying; never run competing uploads. After an unknown build submission,
reconcile the operation/build before resubmitting. Apply the verified transport
to dispatch, polling and artifact retrieval as well as upload, while preserving
authentication, certificate validation and the canonical release entry point.

The first canonical invocation then refused before recording intent or sending a
Cloud Build request: its 60-second command budget was exceeded by three SDK
IPv6-fallback delays of about 40 seconds each. The owner confirmed no intent,
operation or job existed. An authenticated read of the exact 18,320-byte request
with task-local IPv4 address selection completed in six seconds and matched its
SHA. The scoped SDK process uses `CLOUDSDK_PYTHON_SITEPACKAGES=1` and
`PYTHONNOUSERSITE=1`; TLS, credentials, the canonical helper and global network
configuration are unchanged. Apply that process-local transport to the actual
submission too. This is a successful control-path read, not a successful rollout.

### Controller-owned ConfigMaps are a separate authority

`deploy/helm/veyviz-hub/templates/runtime-config-request.yaml` uses the existing
object on upgrades, marks it controller-owned and emits request data only on
installation. Its generation is application state, not a release prerequisite.
The first narrowed attempt incorrectly added a historical-generation requirement;
the two-object Cloud read `6f6cbd2f-6bf0-4caa-bf2d-b9f5d1356a8a` proved the exact
disagreement. That failed attempt dispatched no Helm change.

The three names declared in `runtime-config-generated-skeletons.yaml` share the
same upgrade ownership contract. The exact source- and UID-bound class is:

- `runtime-config-mqtt-acl`
- `runtime-config-processor-cameras`
- `runtime-config-live-transcoder-cameras`
- `runtime-config-request`

For these four objects, the permanent rule is **no upgrade data write or data
ownership acquisition**, rather than an eternal generation/hash lock:

- Preserve identity, repaired metadata and ownership checks. Exclude only these
  declared owners' data from comparison with the old historical snapshot.
- Validate the current request and record its generation/hash as evidence.
  Compare API proof with its corresponding fresh read, rather than old bytes.
- Inspect the actual Helm-generated request: it must not replace/delete `data`
  or `binaryData`, or acquire their ownership. Render omission alone is not proof.
- Allow legitimate request advancement during the rollout; revalidate current
  mode/targets, identity and metadata afterward. Never restore old request data.
- Regression cases must accept valid advancement, including between admission
  and postproof, and reject wrong identity, unauthorized data writes, ownership
  acquisition, wrong scoped mode/targets and unrelated ConfigMap changes.

The six-object read `db233e06-bb05-4455-b52b-f6f35de86e21` succeeded on 16 October:
the three generated objects retained identical data; their owner-written
`runtime.veyviz.com/generated-generation` annotation advanced. The request object
retained its identity but had lost declared Helm metadata under the old writer.
Restore that metadata explicitly and verify the qualified controller preserves
it for request writes as well as generated writes.

The two other objects, `api-gateway-core-pdb` and `web-pdb`, differed only in their
status owners' managed-field timestamps. Admit clock evolution only with equal
owner envelopes, ownership fields, specification and identity. PDB specification
changes do not inherit the ConfigMap policy.

These rules belong to the declared ownership contracts of exact resources; they
are not permission to ignore other configuration or arbitrary drift. A
whole-object compare-and-swap would recreate the same avoidable contention.
JS preflight alone did not cover all historical inventory/Secrets, so its PASS
cannot justify deleting all Go protections. Remove duplicated historical policy
only where explicit, hash-bound admission coverage replaces it; retain fresh
identity/content checks and independent actual PATCH/API protection.

Failure diagnostics must retain identity, changed leaf paths and opaque value
hashes, with only approved nonsensitive values. A false boolean without the
actual difference forced another discovery job; do not reproduce that failure.

## Gate acceptance scope

The user authorized synthetic positive/zero detector outputs, with actual
admission, published configuration, result ingestion/display and temporary alert
delivery checked through the application. Do not claim real-person detector
accuracy. Restore Gate counting ON and its person-present alert OFF. Keep all
authorized feeds available for parallel authorized AI use; do not enable Floor
Entrance counting as a side effect.
