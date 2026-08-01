# RCA Current Product Recurrence Audit

Date: 2026-07-15

## 2026-08-01 Four Recurring Classes Found Across The Simplification And Cost Programs

This entry covers 2026-07-26 to 2026-08-01. Each item below recurred in more than
one service or screen, written by more than one author, which is what makes it a
class rather than a defect.

### Class 1 — A heavy client built at module scope or in a constructor

- Symptom: every pod of a service pays a library's memory and startup cost for
  the whole life of the process, whether or not it ever performs that work. It
  never surfaces as a failure, only as a bill and a slower rollout.
- Instances closed: `services/reports` built `pdfkit` at import (~24 MB resident,
  ~0.8 s startup) for a format production never renders, and `nodemailer` (~13 MB)
  whether or not it ever sent mail; reports also loaded playwright/chromium the
  same way. `services/recordings` and `services/watchlist` each constructed the
  Google Cloud Storage client in the constructor (~0.5 s, ~18 MB per pod).
  `services/runtime-config-refresher` built `dockerode` at module scope
  (25.7 MB / 1461 ms in isolation, ~14-17 MB marginal inside its own boot graph)
  although it is reached only when a rendered file actually changed.
- Root cause: an import is the cheapest thing to write and its cost is invisible
  at the call site. Nothing in the build, the tests or the gates prices it, so
  the default is always eager and the correction only ever happens deliberately.
- Repair pattern: `import type` for the types so typing is unchanged, and a
  private getter or an `await import(...)` at the call site for the value. Where
  a `null` client already meant "this feature is switched off", the lazy form
  must still return `null` and must not throw, so a deployment with the feature
  off pays nothing at all.
- Counter-examples that must NOT be converted, established while sweeping: a
  metrics registry whose default collector samples continuously from boot
  (deferring it silently changes what the metric means, not when it loads); the
  broker, websocket and Redis clients of a service whose whole job is holding
  that connection; and anything already behind `lazyConnect`. Several services
  were found already correct; "nothing to do here" was a frequent and valid
  answer.
- Residual: the sweep covered the service tree. `apps/web` and `apps/mobile` have
  not been examined for this class.

### Class 2 — A failure rendered as a successful empty result

- Symptom: the product states something false with full confidence. This is the
  most damaging class in this audit because the operator has no signal that
  anything went wrong.
- Instances: the web Recordings page rendered every camera as "Segments: 0" when
  the recordings request failed but the camera list succeeded, with no error
  anywhere — and a real 502 on that endpoint has already occurred in production,
  so an operator has very likely already been told there is no footage when there
  was. The hub dashboard showed "System healthy" and a zero critical-alerts card
  built from a _failed_ alert-stats fetch, excluded that error from the header
  error surface, and permanently stopped its polling loop, so it sat reporting
  health forever and could never self-recover. The API Gateway treated a storage
  403 and a 404 identically, so a permission refusal on alert stills rendered as
  "No still evidence is available." A mobile report row took its colour from a
  severity field that the owner service overloads with the mail-handoff outcome,
  so a report whose email failed drew a red bar indistinguishable from a critical
  security event.
- Root cause: a `catch` that returns a default, or a code path that cannot tell
  "none" from "could not ask". Both read as defensive programming in review.
- Repair: distinguish absent from refused from unreachable at the point of
  origin, and give each its own user-visible sentence. An empty state must be
  reachable only from a successful request.
- Standing rule this produced: no silent fallbacks, and no catch that converts a
  failure into a value the UI cannot distinguish from real data.

### Class 3 — A gate that fails open

- Symptom: a check reports green while the property it exists to protect is
  unprotected. Worse than no gate, because it is trusted.
- Instances: the LPR tenant-isolation rule asserts a _count_ of scoped reads, so
  a newly added unscoped read leaves the count unchanged and passes — a count is
  not a scope check. All 25 container image baselines were `null`, which the
  size-budget checker reports as SKIPPED, and SKIPPED counts as a pass, so no
  image was guarded at all; an image could have doubled silently. `check:tenant-isolation`
  was red for two weeks, which meant a genuine sixth failure would have been
  invisible among five stale ones.
- Root cause, established by examining all five stale tenant-isolation findings:
  every one was a rule matched against a _code shape_ — a literal, a call
  arrangement, a file path — and every one broke on auto-formatting, a trailing
  comma, a security hardening that changed the matched shape, or a test file
  moving. None was an isolation hole.
- Repair: `files: ["dist"]` and the image-budget workflow now give the size gate
  something real to measure; the image baselines are being recorded from measured
  builds so the gate stops reporting SKIPPED-as-pass. The stale tenant-isolation
  rules were corrected against source.
- Unrepaired: the LPR rule is still a count. It should assert that every read is
  scoped, not how many are.

### Class 4 — A configuration surface that changes nothing

- Symptom: an operator sets a value, the product accepts it, and no behaviour
  follows. The setting looks like control and is a decoy.
- Instances: `aiHdAllowedPeers`/`aiHdDirectAddress` were a full web admin surface
  that the connector never consults, since it authorizes by hub-signed ticket.
  Watchlist `notification_routing` recipients are display labels only. The
  WhatsApp path ships with `AISENSY_DRY_RUN` still `true` in the committed
  production values, so it would report success while sending nothing.
  `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` survived until only one answer was
  possible. `streamTicket.publicKeyPem` is empty in the chart default and absent
  from production values, so direct feed is fail-closed off and worth nothing
  until an operator generates that key.
- Root cause: a surface outlives the mechanism behind it, or ships ahead of it,
  and nothing fails when the two disagree.
- Repair: the peer-address surface was removed and the admin UI re-pointed at the
  ticket model rather than deleted, so the operator kept their only way to grant
  that permission. `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` was deleted outright.
- Unrepaired and owner-facing: every notification channel is off in the committed
  production values (report email, alert email, WhatsApp dry-run, and both push
  env vars absent from all three build profiles). The product would generate
  alerts that reach nobody.

### Process recurrence worth recording

- Three separate sessions were ended while a workflow was still running, each
  leaving completed but unreported work on disk (40, 51 and 91 files). All of it
  was salvaged by hand rather than discarded, but only because `git status` was
  checked before relaunching. Commit at short intervals; check the working tree
  before starting anything.
- `context/CURRENT_TASK.md` is `@`-imported by `CLAUDE.md` and therefore loads
  into every agent spawned in this repo. At 1303 lines it consumed roughly 70k
  tokens of a subagent's window before it read a single source file. Keep it
  trimmed; the archive is the place for settled history.

## 2026-07-22 Source-To-Generated And Greenfield Portability Drift

- Symptom: the checked-in Helm runtime bundles contained production wiring that
  was not guaranteed to survive regeneration from the declared Kustomize
  sources. The greenfield runner also embedded the current project and source
  repository in several phases, so a successful deployment in `veyviz-product`
  did not by itself prove that the same source could provision a new project.
- Root causes: the exact-parity validator compared CRLF-normalized generated
  output with byte-sensitive checked-in files, Topology's declared refresh
  backend differed from the retained runtime bundle, and project bootstrap,
  DNS ownership, release identities, evidence paths, and target inputs were not
  represented by one validated target descriptor.
- Repair: Topology's Kustomize source now declares the production backend, both
  Helm bundles were regenerated from source, and the parity gate enforces exact
  output for the default and cost-cell profiles across all 109 Kustomize entry
  points. A target-profile renderer now produces validated Terraform backend,
  tfvars, Helm values, and target metadata without writing secret values. A
  separate protected project-bootstrap root creates the project and state
  authority, while Terraform owns Cloud DNS and returns the parent-delegation
  name servers. The deployment runner consumes that descriptor in every phase
  and rejects dirty source, mutable image references, or missing evidence.
- Supply-chain control: Cloud Build signs immutable image digests with KMS,
  generates SBOM and provenance, scans the SBOM with a digest-pinned Grype
  image, fails on critical findings, and exports all three evidence types to
  the release bucket. The final Proof phase runs the product proof harness
  against the exact candidate.
- Human/external boundary: a new GCP account still requires authenticated
  operator or Workload Identity authority, organization/folder/billing
  authority, private provider and Tailscale inputs, and parent-domain NS
  delegation when DNS is hosted outside the new project. These are external
  authorities, not undocumented product-runtime repair steps.
- Validation state: source, schema, Terraform, Helm, Kustomize, parity, and
  supply-chain configuration gates pass locally. A clean-account execute run
  and exact-candidate product proof remain release evidence and must not be
  inferred from source validation.

## 2026-07-15 Greenfield Deployment Outcome

- Cloud Build `b30979bd-012c-44cc-b7ae-38f2668b3254` and signing run
  `e43cd5b8-e975-4cc4-a071-5ba7b1b7d10b` completed the release supply-chain
  path. The deployed Runtime Config controller digest is
  `sha256:c0b816978b824e147a7eb59ba6ef16dec80b8f6a55e02f39f00e11982eaee0ad`.
- Helm revision 25 is deployed. All 32 expected workloads are ready, Runtime
  Config is 2/2 Ready, Mongo authority proof passes 13/13, and backend health
  passes 9/9.
- Helm rollback to revision 20 cleared the interrupted release, then the
  corrected digest-pinned chart converged at revision 24. No direct Kubernetes
  mutation was used.
- Terraform edge apply completed with 36 additions, 0 changes, and 0 destroys.
  After certificate rotation and temporary-generation retirement, the final
  post-apply plan reports no changes with digest
  `sha256:ed3c952f1f78d382ec91aaee8dd51c774194ea970d0347b00306c53acf0ffbe6`.
- The new edge addresses are `136.110.129.233` for `app.veyviz.com` and
  `34.149.52.41` for `ingest.veyviz.com`. Public DNS resolves to those
  addresses, both Certificate Manager certificates are `ACTIVE/AUTHORIZED`,
  App root/login/health/browser proof passes, and TLS verifies without an
  ignore-certificate-errors bypass. A local ISP recursive resolver may retain
  the previous App address until its cached TTL expires; authoritative and
  public-resolver proof is current.
- Consolidated evidence:
  `docs/product-readiness/veyviz-product-greenfield-deployment-evidence-2026-07-15.md`
  and
  `artifacts/deploy/veyviz-product-greenfield/20260715-veyviz-product-greenfield-final-evidence.json`.

## 2026-07-15 Managed Certificate Authorization And Safe Retirement

- Symptom: the App certificate initially remained in provisioning after DNS
  cutover, and a later cleanup apply could not delete the temporary certificate
  generation because it was still referenced by a Certificate Map entry.
- Root causes: certificate authorization had observed the previous DNS address
  before global cache expiry. Separately, Terraform modeled map detachment and
  certificate deletion in one apply, while the Certificate Manager API requires
  the reference to be removed before the referenced certificate can be deleted.
- Article controls grounded against runtime: the App forwarding rule listens on
  TCP 443; `app.veyviz.com` has no AAAA; neither App nor Ingest has a restrictive
  CAA record; and Certificate Manager reports both certificates as
  `ACTIVE/AUTHORIZED`. This stack uses Certificate Manager, so the relevant CLI
  is `gcloud certificate-manager certificates describe`.
- Repair: Terraform now separates managed certificate generations from attached
  serving generations and rejects an empty serving set or an attachment that is
  not managed. Rotation polling accepts any active approved generation, while
  retirement uses reviewed detach-then-delete plans.
- Failure safety: Google's `RESOURCE_STILL_IN_USE` rejection prevented the
  unsafe same-apply deletion. The original active certificate stayed attached,
  HTTPS stayed available, and no manual load-balancer or Kubernetes mutation
  was used.
- Prevention: future rotation is create/authorize, attach, verify, detach old,
  then delete old. Regression tests lock the independent managed/attached sets
  and the runbook records the two-stage retirement rule.
- Closure state: live-closed in `ab248a03`, `339665e3`, `0b5c1304`,
  `6bb6fd11`, and `e9b8be61`. Both public certificates are active, the temporary
  generation is deleted, all 9/9 backends are healthy, browser/TLS proof passes,
  and final Terraform plan digest
  `sha256:ed3c952f1f78d382ec91aaee8dd51c774194ea970d0347b00306c53acf0ffbe6`
  reports no changes.

## 2026-07-14 Greenfield Mongo Bootstrap Deadlock

- Symptom: the first `veyviz-product` Helm install failed at the
  `keycloak-prod-bootstrap` post-install hook. Domain services timed out while
  selecting MongoDB even though the MongoDB pod and endpoint were healthy.
- Root cause: bootstrap deliberately set Mongo authentication to `bootstrap`
  and its NetworkPolicy to `closed`, but the allow-list admitted only Mongo
  initialization and user-reconciliation pods. Keycloak bootstrap calls IAM
  through API Gateway to seed bindings; IAM therefore required Mongo before
  Helm could promote the release to authenticated `clients` mode.
- Product impact: Helm revision 1 failed, Keycloak tenant access bootstrap could
  not complete, and Mongo-backed services crash-looped. Unrelated GKE
  `kube-system` and `gmp-system` 0/0 DaemonSets were not causal.
- Repair: bootstrap now admits the exact IAM pod identity in addition to Mongo
  bootstrap identities. Enforced mode no longer uses namespace-wide
  `podSelector: {}`; it admits only explicit component+name pairs for the 18
  legitimate Mongo clients, proof, and backup workloads.
- Prevention: focused Helm rendering asserts the exact bootstrap and runtime
  selector sets, rejects Web/Gateway access, and rejects wildcard pod access.
- Validation: the focused Mongo bootstrap suite passes 4/4, Helm lint passes,
  and `git diff --check` passes. Runtime closure remains pending until the
  repaired Helm release reaches authenticated client mode and converges.

## 2026-07-14 Helm And HPA Replica Ownership Conflict

- Symptom: the Helm recovery upgrade stopped before the Keycloak hook because
  server-side apply reported conflicts on spec.replicas for Alerts,
  Recordings, and Watchlist while their HPAs were actively scaling them.
- Root cause: production enabled HPAs for 21 Deployments, but the runtime-bundle
  generator removed static replica ownership for only five. The checked-in
  bundles and four standalone service templates therefore still told Helm to
  own replica counts that Kubernetes had delegated to the HPA controller.
- Product impact: Helm could not safely resume the failed greenfield release
  without either overwriting live autoscaler state or forcing field ownership.
- Repair: all configured HPA targets now omit spec.replicas; standalone
  templates retain their configured replica count only when their HPA is
  disabled. The runtime-bundle generator uses the same complete workload set.
- Prevention: the focused production render test compares the generator set to
  the production HPA configuration and asserts that every rendered HPA target
  omits spec.replicas for both default and cost-cell profiles.
- Unsafe workaround rejected: --force-conflicts was not used because it would
  hide the ownership defect and can reset live scale during later upgrades.
- Validation: focused Helm availability tests pass 9/9, Helm lint passes, and
  git diff --check passes. Runtime proof follows through the staged Helm
  bootstrap and authenticated enforcement rollout.

## 2026-07-14 Clean Mongo NamespaceNotFound Startup

- Symptom: on a clean Mongo authority, Alerts, Analytics, and Reports could
  fail module initialization before their first projection write. Their tenant
  index maintenance called `collection.indexes()` while the collection did not
  yet exist, and Mongo returned code `26` / `NamespaceNotFound`.
- Root cause: the startup migration treated index discovery as proof that a
  collection already existed. A missing namespace is normal on a clean Mongo
  database and should mean "no indexes yet," but it was handled like an
  authorization, connectivity, or database failure.
- Why `vevyiz-tenants` masked it: its long-lived service databases already had
  the projection collections and indexes. Index discovery therefore succeeded,
  so restart and upgrade tests exercised migration of populated namespaces,
  not first startup against an empty database.
- Repair: the three services normalize only Mongo code `26` or code name
  `NamespaceNotFound` to an empty index list and then create the required
  tenant-scoped unique indexes. Every other index-listing error is rethrown;
  the clean-start exception does not weaken authorization or availability
  failure handling.
- Recurrence control: clean-database startup is a separate release case from
  upgrade/restart. Alerts and Analytics must create unique
  `{tenantId, id}` indexes for agents, cameras, and zones; Reports must create
  `{tenantId, id}` for agents and `{tenantId, cameraId}` for live state.
- Tests: the three tenant-index maintenance suites cover missing collections
  and exact index creation. Analytics covers both Mongo error forms; all three
  retain fail-closed coverage for an unrelated error such as code `13`.
- Closure state: closed on the clean greenfield deployment. Helm revision 25
  converged 32/32 expected workloads, Mongo authority proof passed 13/13, and
  backend health passed 9/9 on the deployed release.

## 2026-07-15 Optional Processor RBAC And Existence Ordering

- Symptom: Runtime Config could not complete a clean deployment when the
  optional `cloud-processor` workload was deliberately disabled and absent.
  The controller needed to distinguish an expected missing optional target
  from a required-target failure.
- Root cause: Kubernetes authorization is evaluated before object existence.
  When `cloud-processor` was omitted from the controller Role, an attempted
  lookup or patch returned `403 Forbidden` before Kubernetes could return the
  `404 Not Found` that the optional-workload path was designed to tolerate.
- Repair: the controller marks processor absence optional only when explicitly
  configured, treats only an optional-target `404` as an applied no-op, and
  continues to fail closed for required-target `404` or any non-404 error. The
  Role always permits exact `get` and `patch` access to the named
  `cloud-processor` and `live-transcoder` Deployments, without broad Deployment
  access, so existence can be evaluated after authorization.
- Prevention: runtime tests cover optional 404, required 404, non-404 failure,
  and skipped rollout observation. Helm tests lock the exact Deployment
  resource names and verbs when the processor is disabled.
- Closure state: source-fixed in `e3ab7e45` and `caddd765`, regression-covered,
  and live-closed by Runtime Config 2/2 Ready on Helm revision 23.

## 2026-07-15 Stale One-Node-Pool Greenfield Validator

- Symptom: the greenfield configuration validator rejected the approved
  production profile after Terraform added a bounded rollout pool, because the
  validator still required exactly one `app-e2` node pool.
- Root cause: the validator encoded the earlier one-pool topology instead of
  the current source-of-truth profile. Its stale exact-set assertion turned a
  valid rollout-capacity control into a preflight failure.
- Repair: validation now requires exactly `app-e2` and `rollout-e2`, including
  each pool's approved machine type, locations, total autoscaling bounds, and
  location policy. Per-zone autoscaling keys and any extra pool remain
  rejected.
- Prevention: focused tests mutate both pools and prove that missing, extra, or
  drifted pool definitions fail validation while the approved profile passes.
- Closure state: source-fixed and regression-covered in `6c10bbb8`; the
  deployed revision reached 32/32 ready workloads and the Terraform edge apply
  completed 36 add, 0 change, 0 destroy with a no-change post-plan.

## 2026-07-15 Reports Singleton HPA Drift

- Symptom: the clean production cell scaled `reports-service` from one to four
  replicas while its Deployment still declared that scheduled report
  generation must remain singleton. Each replica runs the same minute
  scheduler, so enabling a tenant schedule could generate duplicate reports
  even though delivery jobs themselves are durable and idempotent.
- Root cause: the production HPA profile allowed four Reports replicas while
  the application has only a process-local scheduled-run guard and no
  distributed scheduler lock. The deployment annotation documented the
  constraint but Helm did not enforce it.
- Repair: both production profiles now set the Reports HPA minimum and maximum
  to one. Other services retain bounded HPA scaling, and Reports can scale only
  after scheduled generation gains a distributed ownership contract.
- Prevention: the greenfield HPA render test requires
  `reports-service-hpa.spec.maxReplicas=1`, and the operator runbook states the
  singleton and rollout-capacity rules explicitly.
- Closure state: live-closed in `144aa821` on Helm revision 25. The HPA reports
  minimum/maximum `1/1`, and the Reports deployment is ready `1/1`.

## 2026-07-14 Clean-Project MQTT Baseline And Generation Zero

- Symptom: a clean project could start with zero topic rules for
  `veyviz-bridge`. The bridge still subscribed to its four tenant-prefixed
  platform telemetry topics, so the broker denied useful telemetry. At the
  same time, Mongo authority initialized the refresh state at generation `0`;
  `getRequest()` returned no request and reconcile exited without creating the
  first authoritative ACL generation.
- Root cause: least-privilege rendering incorrectly made the bridge's baseline
  read subscriptions conditional on both agent and camera topology. The
  controller also treated generation `0` as "nothing to reconcile" instead of
  an uninitialized authority that must create one idempotent bootstrap request.
  Helm's clean-install ACL skeleton repeated the zero-topic assumption.
- Why `vevyiz-tenants` masked it: the populated environment already had tenant
  topology, non-zero refresh generations, and retained controller-generated
  ACL data. Its restart path never exercised empty topology plus generation
  `0`, and the retained ConfigMap concealed the deficient clean-install
  skeleton.
- Repair: Helm bootstrap, the runtime renderer, and the MQTT Bridge contract
  now agree on exactly four bridge baseline reads: agent heartbeats, camera
  state, processor state, and SD frames under `tenants/+/agents/+`. Writes
  remain concrete topology-scoped paths; wildcard writes and tenantless topics
  remain forbidden. With authority present and no positive generation, the
  controller creates one idempotent ACL bootstrap request at generation `1`,
  tolerating a missing snapshot only for that exact empty-authority bootstrap.
- Recurrence control: clean-project proof must start without topology, an ACL
  ConfigMap, or a positive authority generation. It must produce the same four
  reads in the Helm skeleton and runtime render, apply generation `1`, and
  remain generation `1` on repeated reconcile until a real refresh arrives.
- Tests: renderer tests lock the empty-topology baseline and prohibit wildcard
  writes/tenantless topics; MQTT Bridge routing tests compare its subscriptions
  with both renderers; authority-controller tests prove idempotent generation
  `1` bootstrap and preserve fail-closed behavior for any other missing
  authority snapshot.
- Closure state: source-fixed and regression-covered in `b960a121`; broker
  acceptance and connector telemetry on the greenfield release remain live
  closure evidence.

## 2026-07-14 Runtime Config Status RBAC And Helm V4 SSA Ownership

- Symptom: production values intentionally omitted the Helm-created
  `runtime-config-status` ConfigMap, but the controller Role allowed only
  `get`, `update`, and `patch` on named runtime ConfigMaps. The controller could
  not create the absent status surface. Recovery then exposed a second issue:
  a Helm v4 server-side apply upgrade, and its rollback-on-failure path, could
  conflict when an older chart revision rendered mutable ConfigMap `data` that
  the runtime-config controller had since changed and owned.
- Root cause: runtime ownership was split in prose but not in the apply
  contract. The controller was expected to create a missing status ConfigMap
  without `create` RBAC. Separately, Helm templates used `lookup` to echo live
  controller data into the rendered manifest; preserving the value did not
  stop Helm v4 SSA from declaring ownership of that field. Rolling back to a
  revision with the same data-bearing manifest repeated the conflict rather
  than restoring a clean ownership boundary.
- Why `vevyiz-tenants` masked it: its retained runtime ConfigMaps already
  existed, so the controller only needed named read/update/patch permissions.
  Its long-lived release also carried historical resource and apply ownership
  state instead of exercising a new Helm v4 SSA install followed by controller
  mutation and automatic rollback.
- Repair: runtime-config RBAC now permits namespace-scoped ConfigMap `create`
  while keeping every read/update/patch operation restricted to the five named
  controller surfaces. A clean install seeds only missing request/generated
  ConfigMaps as retained pre-install hooks. Upgrades render metadata only and
  never reapply controller-owned `data`; when production omits status, the
  controller creates it. `--force-conflicts` remains rejected because it would
  transfer mutable data ownership back to Helm and conceal the defect.
- Recurrence control: future rollback targets must not contain Helm-owned data
  for the five controller ConfigMaps. Prefer the forward-fixed chart; before a
  reviewed rollback, inspect the target manifest and use a server-side dry run.
  Do not classify rollback as proven merely because the upgrade command reached
  its rollback phase.
- Tests: Helm lifecycle tests assert that install renders five retained hooks,
  upgrade renders metadata without data, the production upgrade omits absent
  status, and broad ConfigMap RBAC contains only `create`. Named
  get/update/patch permissions remain exact. These source tests cover install
  and upgrade ownership, and the live rollback/forward rehearsal recorded
  below closes the runtime gate.
- Closure state: live-closed in `7074b598`. Runtime Config is 2/2 Ready, the
  reviewed Helm rollback to revision 20 and forward convergence through
  revision 24 passed, and final revision 25 is deployed. No direct Kubernetes
  mutation was used.

## 2026-07-15 Camera Save False 500 After Policy Audit TCP Close

- Symptom: `POST /web-api/cameras/register` returned HTTP `500` and the UI
  reported that the camera was not saved, while a later read showed the camera
  had already been persisted. Retrying could therefore create confusing
  operator state.
- Root cause: Topology persisted the camera and then recorded the required
  policy-audit event using plain Nest TCP, while Policy Audit port `7001` was
  configured as TLS-only. The server accepted the socket and closed it during
  protocol negotiation, so Topology surfaced `Connection closed` after the
  camera write and API Gateway translated it into a generic `500`.
- Repair: the Topology policy-audit owner client now uses the mounted internal
  CA, verifies the `policy-audit-service` server identity, and requires TLS 1.2
  or newer. It also discards a failed transport and retries the same
  tenant-scoped idempotent audit command up to three times by default. The
  retry count remains bounded from one to five by
  `POLICY_AUDIT_RPC_ATTEMPTS`.
- Recurrence control: the focused regression forces the first policy-audit
  client to return `Connection closed`, proves that it is closed, and proves
  that a new client completes the same command. Existing tests continue to
  enforce owner-service-only audit writes and fail-closed internal-token
  behavior.
- Verification: focused Jest `4/4`, Contracts/Shared/Topology builds, and
  `git diff --check` passed. Cloud Build
  `03748275-2fdb-492a-95db-e7bcc9395a2e` produced Topology digest
  `sha256:5aef40eaef75a0218765bd9a258fc7d011273d7d4906eede5d63dbd2bd49b17f`;
  signing/SBOM/provenance build `5bbe1694-0ea3-48f9-9d05-af5f04cb3a52`
  verified it. Helm revision `26` deployed that digest. One authenticated
  Pukalakkatt camera save returned HTTP `201` with request id
  `7f91e2ea-8f51-40b6-9649-3b509a5634c4`, the UI closed the editor and read
  `cam-01` back. That single success was incorrectly treated as closure.
  A later request, `d8ae3732-d807-46d1-bf78-d78b3ba2d4e9`, failed all three
  fresh clients with `Connection closed`, exposing the TLS mismatch.
- The first repair did not close the complete request chain. Two additional
  clean-project defects were found during repeated UI/API proof:
  1. API Gateway's IAM audit reader looked only for an inline
     `INTERNAL_SERVICE_TOKEN`, while production correctly mounted the token at
     `INTERNAL_SERVICE_TOKEN_FILE`. The reader failed before opening the
     Policy Audit connection.
  2. Policy Audit placed the canonical and legacy `@MessagePattern`
     decorators on the same controller methods. Nest retains one message
     pattern metadata value per method, so `iam.audit.record` and
     `iam.audit.list` were not registered. A valid TLS and token-authenticated
     RPC therefore returned `There is no matching message handler defined in
the remote service`.
- Complete repair: API Gateway now resolves the mounted token file, calls the
  canonical `policy-audit.record` and `policy-audit.list` contracts, and Policy
  Audit exposes explicit legacy adapter methods for compatibility instead of
  stacked decorators. Focused Policy Audit tests pass `7/7`, Gateway IAM and
  permissions tests pass `8/8`, both services build, Helm lint/template pass,
  and `git diff --check` passes.
- Deployment proof: Cloud Build
  `1c7af857-4acd-4565-b823-9a84f3cecd2b` produced API Gateway digest
  `sha256:7713c4a2a235deec3a5ddad2b7162a14b0514b2c06f7de2c537440a3fc35546f`;
  Cloud Build `ae5d3eb3-fe6c-4188-b734-f727a692734e` produced Policy Audit
  digest
  `sha256:7b4bb49fd99228f42d5b3d6e90779c81a5b9cd6df7404c9534445dbf056c7286`.
  Signing/SBOM/provenance builds
  `999c115c-edbe-4aaa-9344-e2299389925b` and
  `34e364e8-d420-4616-bcf8-aff15a003a34` verified the images. Helm revision
  `30` deployed both immutable digests.
- Final live proof: the authenticated Pukalakkatt UI camera editor saved
  `cam-01` without an error dialog. Gateway recorded
  `POST /api/cameras/register` HTTP `201`, request id
  `527b59d9-165b-45a4-8249-e16aba67a193`. The Access Control page then loaded
  the same owner path; Gateway recorded `GET /api/iam/audit` HTTP `200` with
  request ids `8545d733-b1cb-4c85-9d5e-233a13b3e065` and
  `f97bd620-bcf7-4326-a6cf-445e839e7185`.
- Closure state: live-closed at Helm revision `30` by source commits
  `840d0734`, `58a2770d`, and `226ff25d`, with digest overlays in `7d063dda`,
  `08a34abd`, and `29d6cb38`. No direct Kubernetes mutation was used.

### Related Policy Audit Read Failure

- During repeated camera-save proof, `GET /api/iam/audit` returned HTTP `500`
  before contacting Policy Audit. API Gateway's IAM audit reader accepted only
  an inline `INTERNAL_SERVICE_TOKEN`, while the production chart correctly
  delivers that credential through `INTERNAL_SERVICE_TOKEN_FILE`.
- Repair: the IAM audit reader now uses the shared owner-token resolver, which
  supports the production file mount and still fails closed when neither file
  nor inline development value is available. The final live readback returned
  HTTP `200` twice after the canonical command registration repair described
  above.

## Deployed And Fixed

- Device certificate expiry compatibility and Product-owned re-enrollment.
- Device Identity issuing-CA alignment with the ingest trust boundary.
- Service-owned Mongo authority and cross-database denial.
- API Gateway domain-owner routing for extracted services.
- Alerts ingress/token wiring and live-transcoder token separation.
- Signaling publish URL ownership.
- Tenant discovery and workspace naming.
- Alert public-id delivery correlation and SMTP login alignment.
- Watchlist durable state and notification delivery persistence.
- Topology owner-boundary extraction guardrails.
- Connector heartbeat/live-state forwarding through the scoped telemetry token.
- Live-state tenant authority preservation across the Analytics command.

## Confirmed Current Recurrence

- Policy Audit historical integrity remains invalid for legacy pre-production
  chains. The verifier is bounded and healthy, but historical authoritative
  rows do not satisfy the current canonical chain contract. This remains a
  production evidence blocker until an approved audited chain epoch excludes
  the legacy rows without rewriting them.

## Not Yet Proven Live

- Forensics processor callback completion: dispatch is configured, but a final
  request-to-callback-to-result proof is absent.
- External webhook receiver acceptance: prior watchlist signature rejection and
  topology authentication rejection are receiver-side proof blockers until the
  receiver is configured for the Veyviz contract.
- AI-HD media transport remains blocked for the current Windows test connector
  because its host cannot establish TCP connectivity to the configured camera
  RTSP endpoint. The Product command path is proven through Helm revision 373:
  authenticated UI disable/enable requests returned `200`, Runtime Config
  published versions 23/24, and the connector acknowledged both policies. The
  enable command also obtained a valid `hd_ai` publish ticket. This is now a
  camera-source reachability blocker, not a Hub toggle or MQTT command blocker.

## Closed Since The Initial Audit

- Authenticated AI-HD toggle readback is closed at Helm revision 373. Disable
  settled as `Disabled`; enable settled as `Enabled`; API Gateway completed
  both PATCH requests in approximately 24 ms; the connector acknowledged
  version 23 (`false`) and version 24 (`true`).

## Acceptance Rule

Source fixes and healthy pods are not sufficient. A recurrence is closed only
when the final deployed digest passes the relevant owner API and human UI
readback with tenant isolation intact.
