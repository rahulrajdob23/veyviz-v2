# Redis External Publisher Access

Redis external publisher access is a privileged production integration mode. It is not part of the normal service-client mTLS HTTP contract.

Current status:

```text
not production-active
```

Reason: external vendors must not write directly to Veyviz internal shared Redis streams. Production activation requires the Redis publisher gateway, Redis ACL sync, and `redis-publisher-bridge` to be deployed and healthy.

## Required Production Model

External Redis publishers must use this path:

```text
AI/vendor
  -> Tailscale Redis hostname
  -> Veyviz Redis publisher gateway
  -> Redis ACL per publisher
  -> tenant-prefixed streams
  -> redis-publisher-bridge
  -> internal Veyviz Redis streams
  -> analytics/topology/LPR/dashboard APIs
```

Plain English: vendors write to a tenant-locked front door. Veyviz validates and translates the event before it reaches the internal application streams.

## Performance And Trust Boundary

This path is for external/untrusted Redis publishers. It is not a replacement
for every Redis write inside the trusted Veyviz runtime. It is not every internal Redis stream event path.

Trusted in-cluster services that already run inside Veyviz, use Veyviz service
identity, and write to approved internal streams must not be routed through the external publisher gateway just to reach Redis. For example, an internal AI
adapter owned by Veyviz can use the approved internal ingest/API or internal
Redis path for high-rate occupancy updates instead of adding the external
gateway and bridge hop to every event.

Use the Redis publisher gateway when the writer is outside the trusted Veyviz
runtime boundary, such as a vendor AI service that needs Redis-style publishing.
That boundary is why the path adds Tailscale, Redis ACLs, tenant-prefixed
streams, and bridge validation.

High-rate occupancy and other per-millisecond telemetry must not be declared
production-ready on this external publisher path until there is load proof for
the expected tenant, camera, and event rate. If the expected rate is too high
for one bridge worker reading batches, use a trusted internal path, micro-batch
the external updates, or add a reviewed scaling design such as Redis consumer group workers before vendor release.

## Protocol Decision For High-Rate Occupancy

HTTP ingest is the simplest external contract when a publisher sends moderate
rate updates or micro-batched updates. The publisher calls an ingest endpoint
such as `POST /api/ingest/occupancy`, Veyviz authenticates the request, checks
the tenant and publisher contract, accepts the batch quickly, then writes the
accepted events to internal Redis and database paths.

gRPC streaming is the preferred external contract when Veyviz controls the AI
publisher or can require a high-rate machine-to-machine integration contract.
The client keeps one HTTP/2 stream open, Veyviz can authenticate once per stream,
the protocol supports typed protobuf messages, and the server can apply
backpressure when the bridge, Redis, database, or UI fanout path is falling
behind.

Redis Streams are still the internal realtime bus in both designs. HTTP ingest
or gRPC streaming changes the external front door; it does not remove Redis
Streams from the Veyviz realtime path. After the external event is accepted,
Veyviz can still write to internal Redis Streams for dashboard/UI fanout,
analytics consumers, and database persistence.

Keep the external Redis publisher gateway only when an external vendor insists on Redis protocol
or when a Redis-compatible handoff is an explicit production requirement. In
that case, require micro-batching, load proof at the expected tenant/camera/event
rate, and a reviewed bridge scaling plan before releasing credentials.

### gRPC Compatibility, DTU, And Redis Boundary

gRPC compatibility means the publisher can use Veyviz `.proto` contracts,
generated client code, HTTP/2 transport, protobuf payloads, TLS or mTLS as
required, long-lived stream reconnects, idempotent event IDs, schema versioning,
and server-side backpressure. A vendor that can only send JSON over REST, or
only knows Redis `XADD`, does not support the gRPC path until it can implement
that contract.

For DTU or throughput cost per event, treat gRPC as an external-ingress
efficiency improvement, not as a storage redesign. gRPC streaming can reduce
per-event HTTP request overhead, JSON parsing overhead, and repeated auth work.
It does not automatically reduce MongoDB writes, Redis writes, dashboard fanout,
or database retention load. Those costs change only if the product also changes
batching, aggregation, sampling, persistence rules, or consumer behavior.

gRPC does not replace Redis Streams by itself. In the recommended high-rate
design, gRPC is the external front door and Redis Streams remain the internal
realtime bus:

```text
AI service
  -> gRPC occupancy ingest
  -> tenant/publisher validation
  -> internal Redis Streams
  -> dashboard/API fanout and service consumers
  -> MongoDB or other durable persistence where required
```

Removing Redis from this picture is a separate architecture migration. That
would require Veyviz to replace every Redis consumer, every stream fanout path,
consumer-group style worker, replay/retry behavior, retention/deletion policy,
dashboard realtime feed, and persistence handoff that currently depends on
Redis Streams. Do not describe a move to gRPC as "avoiding Redis" unless that
full replacement design is reviewed and tested.

### Current Occupancy Persistence Behavior

The current topology occupancy consumer does not persist every Redis occupancy
event to MongoDB by default. `OCCUPANCY_PERSIST_RAW_EVENTS=false` is the default
runtime behavior, and raw inserts into `occupancy_events` happen only when that
flag is intentionally enabled.

The default path reads `img:stream`, parses the occupancy payload, checks that
the tenant and camera resolve to a registered camera, and then keeps the latest
pending update per tenant and camera in memory until the next flush. The default
flush interval is `500 ms`. If the same camera sends many updates inside one
flush window, the pending state is coalesced before MongoDB persistence.

MongoDB persistence for the default path writes to `occupancy_camera_rollups`
using batched `bulkWrite` upserts. The rollup identity is one rollup per tenant,
camera, bucketMs, and bucketTs. The current camera rollup bucket is `1000 ms`,
so MongoDB stores a per-second camera sample rather than every raw millisecond
message.

Plain English example: if one camera sends 200 occupancy messages in one
`500 ms` flush window, topology still has to read and validate those Redis
messages, but MongoDB normally receives the latest coalesced camera state for
the current `1000 ms` rollup bucket. This protects MongoDB from raw event volume.
It does not remove Redis/network/parser/topology CPU pressure, so high-rate
external publisher release still requires load proof at the expected tenant,
camera, and event rate.

## Tenant-Prefixed Streams

Vendors must write only to tenant-prefixed streams returned in their handoff package:

```text
tenant:<tenantId>:img:stream
tenant:<tenantId>:analytics:perimeter
tenant:<tenantId>:analytics:footfall
tenant:<tenantId>:analytics:lnpr
tenant:<tenantId>:analytics:stream
```

Forbidden external writes:

```text
img:stream
analytics:perimeter
analytics:footfall
analytics:lnpr
analytics:stream
tenant:<anotherTenantId>:analytics:lnpr
```

The stream tenant, payload `tenant_id`, and registered publisher tenant must match.

## Per-Tenant URL Handoff Ownership

Veyviz provides the Redis publisher URLs to external AI services. The
recommended production model is one Redis publisher URL per tenant, even when
the same AI company operates more than one tenant's AI workload.

Plain English: the Redis URL is the vendor's key. A KGF key should open only
the KGF Redis publishing door. A Pukalakkatt key should open only the
Pukalakkatt Redis publishing door. Both keys may connect to the same gateway
hostname, but they use a different username and password, and Redis ACL grants
different tenant-prefixed streams to each user.

Example handoff shape:

```text
KGF AI service
  Redis URL: rediss://<kgf-username>:<shown-once-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:6379/0
  Allowed stream: tenant:kgf-studio:img:stream

Pukalakkatt AI service
  Redis URL: rediss://<pukalakkatt-username>:<shown-once-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:6379/0
  Allowed stream: tenant:pukalakkatt-builders:img:stream
```

The release is not blocked because Veyviz cannot create URLs. Veyviz owns this
handoff through the Redis publisher Settings/API flow. The release is blocked
because the real live handoff URLs are secret operator inputs and must be used
to prove the keys before they are released to an external AI service. Do not
paste Redis URLs into chat, commit them to Git, or store them in evidence files.

If the one-time password for a publisher was lost, use the approved
`rotate-password` flow for that tenant's publisher and then use the new
handoff URL in the live evidence commands. The handoff URL is given to the AI
service only after same-tenant write, wrong-tenant denial, bridge rejection,
dashboard/API visibility, and load proof evidence pass.

## Redis ACL

Redis ACL is the Redis-level lock. Veyviz generates one user per approved publisher.

Example for a publisher registered under `tenant-a`:

```acl
user redis_vendor_ai_prod_writer on #<sha256-password-hash> ~tenant:tenant-a:img:stream ~tenant:tenant-a:analytics:lnpr +xadd +ping +hello
```

This means:

- `XADD tenant:tenant-a:analytics:lnpr ...` is allowed.
- `XADD tenant:tenant-b:analytics:lnpr ...` is rejected by Redis.
- `XADD analytics:lnpr ...` is rejected by Redis.
- `GET`, `SET`, `DEL`, `FLUSHALL`, and `CONFIG` are rejected by Redis.

## Bridge Validation

`redis-publisher-bridge` must validate each accepted gateway event before forwarding it internally.

Required checks:

- Source stream matches `tenant:<tenantId>:<allowedStream>`.
- Publisher is active and not expired.
- Publisher belongs to the same tenant as the stream key.
- Payload contains `tenant_id` or `tenantId`.
- Payload tenant exactly matches the stream tenant.
- Payload shape matches the target stream contract.

Rejected events must not reach internal application streams. They must be recorded with a reason such as:

```text
raw_stream_denied
tenant_key_not_allowed
payload_tenant_missing
payload_tenant_mismatch
unknown_publisher
publisher_revoked
unsupported_stream
invalid_payload_shape
```

## Activation Sequence

Do not enable Redis publisher runtime until the non-mutating activation preflight passes except for the expected disabled-runtime checks. The approved path is Terraform for cloud resources and Secret Manager metadata, approved secret-material flow for values, then Helm for Kubernetes runtime. Do not use manual Redis ACL commands, manual Kubernetes patching, direct Secret Manager value edits outside the approved operator flow, or direct database edits.

1. Confirm Terraform source declares the Redis publisher resources in `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`.

   Required workload service accounts:

   ```text
   redis-publisher-bridge
   redis-publisher-gateway
   ```

   Required Secret Manager shells:

   ```text
   vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password
   vevyiz-tenants-premium-cell-redis-publisher-gateway-url
   vevyiz-tenants-premium-cell-redis-publisher-acl-fragment
   vevyiz-tenants-premium-cell-topology-redis-url
   vevyiz-tenants-premium-cell-api-internal-service-token
   ```

2. Review the non-mutating WIF and Secret Manager command plan and confirm the Redis publisher bridge/gateway inventory is present. This generator prints command text only; it does not run `gcloud`, `kubectl`, Terraform, or Secret Manager mutations.

   ```powershell
   node tools/gke/generate-wif-secret-manager-commands.mjs `
     examples/gke/operator-inputs.placeholder.yaml `
     --mode plan
   ```

3. Run the Redis publisher Terraform repair plan and confirm it creates or repairs only the expected Redis publisher service accounts, Workload Identity bindings, Secret Manager shells, allowed secret access bindings, and matching Redis gateway Secret Manager versions.

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass `
     -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-repair.ps1 `
     plan `
     -no-color `
     -var-file="../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json"
   ```

   This helper uses Redis publisher targets only. It exists because a broad tenant-cell Terraform plan can include unrelated Secret Manager version rotations. Apply only after the plan is reviewed and it reports only expected Redis publisher additions or repairs.

4. Ensure Secret Manager has enabled versions for the runtime values that activation needs.

   Required enabled versions before Helm runtime enablement:

   ```text
   vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password
   vevyiz-tenants-premium-cell-redis-publisher-gateway-url
   vevyiz-tenants-premium-cell-topology-redis-url
   vevyiz-tenants-premium-cell-api-internal-service-token
   ```

   `vevyiz-tenants-premium-cell-redis-publisher-acl-fragment` is required only if the bridge is deliberately run with `redisPublisherBridge.runtimeRegistry.enabled=false`. Production activation must keep runtime registry mode enabled.

   Terraform-generated Redis gateway secret material is supported. When
   `manage_secret_material=true`, the tenant-cell module uses
   `random_password.runtime_secret` for
   `vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password` and
   derives `vevyiz-tenants-premium-cell-redis-publisher-gateway-url` from that
   same password. That normal Terraform path can create the same two enabled Secret Manager versions
   required by the gateway and bridge.

   Operator-supplied Redis gateway secret material is the controlled override
   path for approved rotations or production-candidate cells where operators do
   not want Terraform to invent new material during a broad apply. It uses
   `runtime_secret_value_overrides` so Terraform still writes the Secret
   Manager versions, but the value comes from the operator process environment.
   This helper is not a technical limitation in Terraform; it exists to keep
   approved operator-owned material out of Git, command text, chat, and docs.

   Use the Redis publisher operator helper when the gateway admin password and
   matching gateway URL must be materialized from an operator-owned shell:

   ```powershell
   $env:VEYVIZ_REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD = "<operator-generated-high-entropy-password>"

   powershell -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1 `
     plan `
     -var-file="../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json"
   ```

   Apply only after the plan changes the expected Redis publisher Secret
   Manager versions and does not destroy unrelated infrastructure:

   ```powershell
   powershell -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1 `
     apply `
     -var-file="../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json"
   ```

   The helper writes both `runtime_secret_value_overrides` entries in one
   Terraform process environment: the raw gateway admin password and the
   matching `rediss://default:<encoded-password>@redis-publisher-gateway.vevyiz-tenants.svc.cluster.local:6379/0`
   URL. Do not create those two versions independently because a password/URL
   mismatch would let the gateway start while the bridge cannot authenticate.

5. Materialize approved Redis publisher gateway PKI before enabling the gateway. The live `internal-http-pki` Kubernetes secret must contain:

   ```text
   internal-http-ca.crt
   node-extra-ca-bundle.crt
   redis-publisher-gateway.crt
   redis-publisher-gateway.key
   ```

   If an existing `internal-http-pki` secret is preserved and lacks `redis-publisher-gateway.crt` or `redis-publisher-gateway.key`, rotate or recreate the approved internal HTTP PKI material before enabling the gateway. The Helm chart intentionally fails fast in this case. For the repeatable Helm-safe path, run `powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/rotate-redis-publisher-internal-http-pki.ps1`; it backs up the live Secret, renders rotated material to a temp file outside the repo, applies it, adopts it into Helm release history while Redis runtime remains disabled, restarts PKI consumers, verifies key names, and deletes the temp file.

6. Run the non-mutating activation preflight.

   ```powershell
   pnpm run check:redis-publisher-activation-preflight -- --report-only
   ```

   Use JSON output when recording release or handoff status:

   ```powershell
   pnpm --silent run check:redis-publisher-activation-preflight -- --report-only --json
   ```

   After the runtime is enabled and live canaries are recorded, copy and fill
   `docs/operations/vevyiz-tenants-redis-publisher-evidence.template.json` with
   non-secret evidence references and pass the file to preflight:

   ```powershell
   pnpm --silent run check:redis-publisher-activation-preflight -- --json `
     --evidence-file artifacts/redis-publisher/<filled-evidence-file>.json
   ```

   The file-based path is the preferred release record because it keeps the
   current release's required canary refs and external load-proof ref together
   in one reviewable artifact. The checked-in template shows the current
   KGF/Pukalakkatt release defaults; a tenant-matrix run should carry its own
   `tenantIsolationCanaryRequirements` from the finalizer output. Do not edit
   the template with real release refs if that would commit environment-specific
   evidence to Git; copy it to an operator evidence folder or artifact location
   first.

   Equivalent one-off CLI form:

   ```powershell
   pnpm --silent run check:redis-publisher-activation-preflight -- --json `
     --canary-evidence kgf-valid-lnpr-write=evidence://ops/redis/kgf-lnpr `
     --canary-evidence pukalakkatt-valid-occupancy-write=evidence://ops/redis/pukalakkatt-occupancy `
     --canary-evidence wrong-tenant-redis-acl-denial=evidence://ops/redis/wrong-tenant-denial `
     --canary-evidence raw-stream-redis-acl-denial=evidence://ops/redis/raw-stream-denial `
     --canary-evidence bridge-payload-tenant-rejection=evidence://ops/redis/bridge-tenant-rejection `
     --canary-evidence dashboard-api-tenant-visibility-proof=evidence://ops/redis/dashboard-visibility `
     --external-load-proof-evidence evidence://ops/redis/external-load-proof
   ```

   The canary evidence reference must point to an operator ticket, log bundle, or release note that proves the canary result. Approved reference forms are `evidence://...`, `https://...`, `gs://...`, `jira://...`, `linear://...`, or ticket keys such as `OPS-1234`. Each CLI argument must use `--canary-evidence <id>=<reference>`; malformed assignments are reported as `--canary-evidence must use <id>=<reference>` in `tenantIsolationCanarySummary.canaryEvidenceInputErrors`. File-based evidence must use `tenantIsolationCanaries.<id>.evidenceRef` or a direct string value for each canary id, and `externalLoadProof.evidenceRef` or `externalLoadProofEvidenceRef` for the load proof. Duplicate CLI IDs are reported as `duplicate --canary-evidence id <id>`, the first supplied value is retained, and credential release remains blocked until the duplicate is removed. Duplicate file/CLI IDs are reported as `duplicate --evidence-file canary evidence id <id>`. In the default current-release CLI form, the canary ID before `=` must match one of the listed current release IDs exactly. In the preferred file-based path, the IDs under `tenantIsolationCanaries` must match the IDs in that evidence file's `tenantIsolationCanaryRequirements`, which lets future tenant matrices use tenant-specific IDs generated from their matrix instead of hard-coding KGF/Pukalakkatt. Unknown canary IDs, including typoed IDs, are reported in `tenantIsolationCanarySummary.unknownEvidenceRefs` and keep credential release blocked until corrected. Malformed `VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON` or `--evidence-file` input is also reported in `tenantIsolationCanarySummary.canaryEvidenceInputErrors` and blocks credential release even when every required ID is otherwise present. JSON evidence IDs are trimmed before use; blank environment JSON IDs are reported as `VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON ids must be non-empty after trimming`, and duplicate trimmed environment JSON IDs are reported as `duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id <id>`. JSON evidence values must be non-empty strings or objects with a non-empty `evidenceRef`; object, array, number, boolean, null, or empty values are not accepted as evidence references. Do not put vendor credentials, Redis passwords, raw payload secrets, or bearer tokens in the reference value. The preflight treats Redis URLs, URL userinfo such as `https://user:password@host/...`, empty approved-scheme references such as `https://` or `evidence://`, control characters such as newlines or tabs, unencoded whitespace such as spaces, auth-bearing query strings, authorization-bearing query strings, password-bearing query strings, token-bearing strings, Basic-bearing query strings, JWT-bearing query strings, SAML request/assertion query strings such as `SAMLRequest=...` or `SAMLResponse=...`, CSRF-bearing query strings, session-bearing query strings, cookie-bearing query strings, access-key query strings such as `AWSAccessKeyId=...`, private-key query strings such as `private_key=...`, authorization-code query strings such as `code=...`, signature-bearing query strings such as `sig=...`, secret-like path segments such as `/token/...` or `/secret/...`, percent-encoded secret-like values such as `%74oken` or `%73ecret=...`, malformed percent escapes such as `%zz`, and similar secret-like values as an unsafe evidence reference, keeps credential release blocked, and emits `[redacted unsafe evidence reference]` instead of echoing the submitted value.

   The external load proof reference is separate from the tenant-isolation canary
   matrix. Use `--external-load-proof-evidence <reference>` to point at the
   operator-owned load-test evidence for the external publisher path. The
   evidence must prove the expected high-rate occupancy or per-millisecond
   telemetry rate for the tenant, camera count, bridge batch settings, and
   worker design being released. This proof is required before vendor credential
   release when using the external gateway/bridge path for high-rate publishers.
   If the proof shows the external path is not fast enough, use a trusted
   internal path, micro-batching, or a reviewed scaling design before releasing
   vendor Redis credentials. The reference must be a non-secret pointer and is
   subject to the same unsafe-reference redaction rules as canary evidence.

   The JSON payload includes machine-readable summaries:
   - `readinessSummary` reports total checks, passed checks, failed checks, pass percentage, pending count, blocker categories, and `liveActivationReady`.
   - `readinessPhaseSummary` separates source evidence, external dependencies, runtime activation, and unexpected blockers so operators can distinguish rendered/source readiness from live GCP/Kubernetes blockers.
   - `activationDependencySummary` reports missing live material for activation, including Secret Manager versions, Redis publisher GSAs, gateway PKI keys, Tailscale readiness, and disabled runtime flags.
   - `tailnetTagPermissionSummary` reports the configured Redis publisher Tailnet tag, live Tailscale condition, rejected requested tags, and whether the failure is specifically a Tailnet tag-permission rejection.
   - `blockerResolutionSummary` reports the blocker category count, first blocker category, and ordered next action list for release and handoff status.
   - `activationPlanSummary` reports total activation steps, ready steps, blocked steps, first blocked step, final step, and `liveActivationPlanReady`.
   - `activationSafetySummary` reports activation safety controls such as server-side dry run, hidden secret output, atomic Helm activation, rollback plan, rollback verification, tenant-isolation canaries, and vendor credential release guard.
   - `vendorCredentialReleaseSummary` reports whether the preflight is ready for vendor credential release and lists the required evidence before release, including strict preflight, runtime convergence, tenant-isolation canaries, external publisher load proof recorded for high-rate occupancy path, and credential-release guard acknowledgement. Credential release stays blocked until every required canary evidence reference is present and safe, until unknown canary evidence IDs are corrected, until canary evidence input errors are fixed, and until required external load proof evidence is present and safe.
   - `tenantIsolationCanarySummary` reports the required canary evidence matrix for accepted same-tenant writes, Redis ACL denials, bridge tenant rejection, and dashboard/API tenant visibility proof. Each required canary reports its stable `id`, `evidenceRef`, `recorded` status, and unsafe evidence reference status. The summary also reports aggregate `missingEvidence`, `unsafeEvidenceRefs`, `unknownEvidenceRefs`, and `canaryEvidenceInputErrors` lists for release handoffs.
   - `externalLoadProofSummary` reports the external publisher load-proof requirement, whether a safe evidence reference was recorded, and whether the reference was missing, unsafe, or invalid.

   Human-readable output mirrors the same canary exception state without printing evidence reference values. The `TAILNET_TAG` line reports whether the Redis publisher Tailnet tag is required, whether it is ready, the configured tag, rejected requested tags, and `permissionRejected=true` when Tailscale returns `requested tags ... are invalid or not permitted`. The `CANARIES` line reports `missing=`, `unsafe=`, `unknown=`, and `inputErrors=` counts. When present, `CANARY_MISSING`, `CANARY_UNSAFE`, and `CANARY_UNKNOWN` lines list only the affected canary IDs, such as `unknownEvidenceRefs=kgf-valid-lnpr-wirte`; `CANARY_INPUT_ERROR` lists only parser error text such as `canaryEvidenceInputErrors=VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON`. The `LOAD_PROOF` line reports only the external load-proof status, readiness, unsafe flag, and input error count.

   Current live report-only status is `27/36` checks passing (`75%`), with source evidence ready, external dependencies blocked, runtime activation blocked, no unexpected blockers, and activation plan readiness at `3/11` steps ready. Treat those values as status evidence only; they do not authorize runtime enablement.

   Expected pass items before Helm activation include:

   ```text
   helm release deployed
   redis-publisher-bridge image digest pinned
   redis publisher bridge runtime registry enabled
   required Redis publisher secret versions exist
   redis publisher bridge and gateway GSAs render and exist
   internal-http-pki contains gateway cert/key
   tailscale namespace and operator are ready
   ```

7. Enable runtime only after the preflight blockers are cleared.

   Required Helm activation flags:

   ```text
   redisPublisherBridge.enabled=true
   redisPublisherGateway.enabled=true
   redisPublisherGateway.tailscale.enabled=true
   ```

   Validate with server-side dry run before applying:

   ```powershell
   helm upgrade vevyiz-tenants deploy/helm/veyviz-hub `
     -n vevyiz-tenants `
     -f deploy/helm/veyviz-hub/values.yaml `
     -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
     --set redisPublisherBridge.enabled=true `
     --set redisPublisherGateway.enabled=true `
     --set redisPublisherGateway.tailscale.enabled=true `
     --dry-run=server `
     --hide-secret
   ```

8. Deploy through Helm only, using an atomic upgrade with wait and timeout, then wait for convergence and rerun the activation preflight without `--report-only`.

   ```powershell
   helm upgrade vevyiz-tenants deploy/helm/veyviz-hub `
     -n vevyiz-tenants `
     -f deploy/helm/veyviz-hub/values.yaml `
     -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
     -f deploy/helm/veyviz-hub/vevyiz-tenants-redis-publisher-activation.yaml `
     --atomic `
     --wait `
     --timeout 10m
   ```

   The activation overlay keeps the normal tenant profile fail-closed while
   making the Redis publisher runtime activation reproducible. It enables the
   bridge, gateway, Tailscale Service, `4Gi` `dynamic-rwo` Redis gateway PVC,
   and standalone Tailscale LoadBalancer mode.

   Runtime resources that must be ready:

   ```text
   redis-publisher-bridge Deployment
   redis-publisher-gateway StatefulSet
   redis-publisher-gateway Service
   redis-publisher-gateway-tailnet Service
   ```

   The Tailscale operator must also be allowed to create a device using the
   Redis publisher tag configured on the Service. For this tenant profile the
   tag is `tag:veyviz-redis-publisher-prod`. If the Service condition reports
   `requested tags ... are invalid or not permitted`, update the Tailnet ACL or
   OAuth client tag-owner permissions for that tag before expecting a Tailnet IP
   or hostname.

   Tailnet tag permission checklist:

   - In the Tailscale admin console, make `tag:veyviz-redis-publisher-prod` a
     valid device tag for this Tailnet.
   - Permit the Kubernetes Tailscale operator's OAuth client to create devices
     with `tag:veyviz-redis-publisher-prod`. This is the part that turns the
     Helm annotation into an allowed Tailnet device identity.
   - Use one of these Tailnet policy paths:
     - direct OAuth-client tag permission: add
       `tag:veyviz-redis-publisher-prod` to the Kubernetes operator OAuth
       client's allowed tags; or
     - delegated tag ownership: keep the operator OAuth client on its existing
       operator tag, then make that operator tag an owner of the Redis publisher
       tag in Tailnet policy. Example shape, replacing
       `tag:veyviz-k8s-operator-prod` with the real tag used by this cluster's
       Tailscale operator OAuth client:

       ```json
       {
         "tagOwners": {
           "tag:veyviz-redis-publisher-prod": ["tag:veyviz-k8s-operator-prod"]
         }
       }
       ```

     Tailscale's Kubernetes operator documentation says the Service annotation
     `tailscale.com/tags` requests Tailnet tags for the exposed workload, and
     Tailscale's tag documentation says `tagOwners` controls who can assign a
     tag. That is why the live rejection means Tailnet/OAuth policy, not Redis
     or Kubernetes, is refusing the requested Redis publisher tag.
     References:
     `https://tailscale.com/docs/kubernetes-operator/install-operator`,
     `https://tailscale.com/docs/kubernetes-operator/reference/rbac`,
     `https://tailscale.com/docs/features/tags`, and
     `https://tailscale.com/docs/features/oauth-clients`.
   - Keep this tag separate from `tag:veyviz-machine-ingress-prod`. Reusing the
     machine-ingress tag makes the Redis publisher endpoint share another
     access boundary, so do it only with explicit security-owner approval.
   - Verify the live Service after the Tailnet policy change:

     ```powershell
     kubectl -n vevyiz-tenants get svc redis-publisher-gateway-tailnet -o jsonpath="{.status.conditions[?(@.type=='TailscaleProxyReady')].status}{' '}{.status.conditions[?(@.type=='TailscaleProxyReady')].reason}{' '}{.status.loadBalancer.ingress[*].hostname}{' '}{.status.loadBalancer.ingress[*].ip}{' '}{.status.conditions[?(@.type=='TailscaleProxyReady')].message}"
     ```

     Or use the read-only helper for a compact JSON status:

     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/check-redis-publisher-tailnet-tag.ps1 -Json
     ```

     The helper reads only Service metadata/status and reports
     `serviceMetadataOnly=true`, `configuredTags`, `rejectedRequestedTags`, and
     `tagPermissionRejected`.

   - Expected good state: `TailscaleProxyReady=True` and at least one
     `.status.loadBalancer.ingress` hostname or IP.
   - If the condition still says `TailscaleProxyReady=False` with
     `requested tags [tag:veyviz-redis-publisher-prod] are invalid or not
     permitted`, the tag permission was changed in the wrong Tailnet, changed on
     the wrong OAuth client, or the operator has not reconciled yet.
   - Rerun strict preflight after the Service becomes ready:

     ```powershell
     pnpm run check:redis-publisher-activation-preflight -- --report-only --values deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --values deploy/helm/veyviz-hub/vevyiz-tenants-redis-publisher-activation.yaml
     ```

9. Run live tenant isolation canaries before giving credentials to vendors.

   Minimum Redis publisher canary matrix:

   ```text
   KGF valid LNPR write to tenant:kgf-studio:analytics:lnpr is accepted.
   Pukalakkatt valid occupancy write to tenant:pukalakkatt-builders:img:stream is accepted.
   KGF credentials cannot write tenant:pukalakkatt-builders:*.
   KGF credentials cannot write raw analytics:lnpr or img:stream.
   KGF key with Pukalakkatt payload tenant is rejected by the bridge.
   Dashboard/API shows each tenant only its own Redis-origin data.
   ```

   These named canaries are the current release evidence sample for the two
   live tenant publishers being prepared now. They are not the architecture
   boundary. The architecture boundary is generic: every registered publisher
   belongs to exactly one `tenantId`, receives only tenant-prefixed streams for
   that tenant, and is validated by Redis ACL plus bridge checks before any
   event reaches internal streams. When more tenants are added, the evidence
   workflow must expand to a tenant matrix instead of treating KGF and
   Pukalakkatt as special product logic.

   The live canary helper uses KGF and Pukalakkatt defaults when no custom
   matrix is supplied. For future tenants, pass `--tenant-matrix-file` with a
   reviewed JSON file instead of changing product code. The helper still proves
   the same generic rules: accepted same-tenant writes, wrong-tenant Redis ACL
   denial, raw-stream Redis ACL denial, bridge payload-tenant rejection, and
   dashboard/API visibility handoff tokens.

   Example tenant matrix file:

   ```json
   {
     "tenants": [
       {
         "key": "tenantOne",
         "label": "Tenant One",
         "tenantId": "tenant-one",
         "redisUrlEnv": "VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL",
         "gatewayClientKey": "tenantOneGateway",
         "stream": "analytics:footfall",
         "validCanaryId": "tenant-one-valid-footfall-write",
         "payload": {
           "kind": "footfall_data",
           "agent_id": "redis-publisher-canary",
           "camera_id": "redis-publisher-canary-footfall",
           "canary": true,
           "data": [{ "line_id": "main", "count": 2 }]
         }
       },
       {
         "key": "tenantTwo",
         "label": "Tenant Two",
         "tenantId": "tenant-two",
         "redisUrlEnv": "VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL",
         "gatewayClientKey": "tenantTwoGateway",
         "stream": "img:stream",
         "validCanaryId": "tenant-two-valid-occupancy-write",
         "payload": {
           "kind": "occupancy_data",
           "agent_id": "redis-publisher-canary",
           "camera_id": "redis-publisher-canary-occupancy",
           "canary": true,
           "data": [{ "name": "atrium", "occupancy": 7 }]
         }
       }
     ]
   }
   ```

   Custom matrix result files carry their own valid-write evidence ids into the
   final evidence file through `tenantIsolationCanaryRequirements`. The current
   KGF and Pukalakkatt ids are release defaults, not permanent product
   assumptions.

Activation is not complete until both Redis ACL denial and bridge payload rejection are proven for wrong-tenant attempts.

   Before running the mutating evidence commands, use the dry-run workflow
   planner to see the remaining env vars, reviewed artifacts, and exact
   commands without printing Redis URLs or other secret material:

   ```powershell
   pnpm run check:redis-publisher-evidence-workflow -- `
     --run-id <run-id> `
     --evidence-ref evidence://ops/redis/<run-id>/dashboard-api-tenant-visibility-proof
   ```

   `tools/quality/redis-publisher-evidence-workflow.mjs` is metadata-only. It
   checks whether required operator env vars are set, whether expected result
   and dashboard/API response artifacts exist, and whether the dashboard
   evidence ref is safe. It prints the ordered commands for live canary,
   dashboard/API visibility proof, external load proof, final evidence
   finalization, and activation preflight with `--evidence-file`.

   Operator helper for the Redis-path portions of the matrix:

   ```powershell
   $env:VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL = "<single tenant rediss URL from approved handoff>"
   $env:VEYVIZ_REDIS_PUBLISHER_KGF_URL = "<KGF rediss URL from approved handoff>"
   $env:VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL = "<Pukalakkatt rediss URL from approved handoff>"
   $env:VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL = "<operator internal Redis read URL>"
   $env:VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL = "<operator dead-letter Redis read URL>"
   $env:VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE = "<path to veyviz-redis-ca.crt>"

   pnpm run check:redis-publisher-external-connectivity-proof -- `
     --expected-host veyviz-tenants-redis-publisher.tail4507f4.ts.net `
     --expected-port 16379 `
     --out artifacts/redis-publisher/<run-id>/redis-publisher-external-connectivity-proof.json

   pnpm run check:redis-publisher-single-tenant-external-proof -- --run-live `
     --run-id <run-id> `
     --tenant-id kgf-studio `
     --wrong-tenant-id pukalakkatt-builders `
     --publisher-id <publisher-id-from-handoff> `
     --expected-host veyviz-tenants-redis-publisher.tail4507f4.ts.net `
     --expected-port 16379 `
     --expected-username <username-from-handoff> `
     --out artifacts/redis-publisher/<run-id>/kgf-single-tenant-external-proof.json

   pnpm run check:redis-publisher-live-canary -- --run-live `
     --dashboard-evidence-ref OPS-1234 `
     --external-load-proof-evidence-ref OPS-5678
   ```

   The external connectivity proof must be run from a normal Tailnet client
   that represents the vendor or AI service path, not from a Kubernetes
   `kubectl port-forward`. It uses the handoff URL and CA bundle, redacts the
   password from output, and fails if a Redis `PING` cannot complete through
   the Tailnet hostname and port. `TailscaleProxyReady=True` only proves that
   the Kubernetes operator created a Tailnet proxy; it does not by itself prove
   that the intended client or vendor tag can open TCP `16379`.

   The single-tenant external proof helper performs the next layer of proof for
   one handoff URL: it writes all allowed tenant-prefixed streams, proves
   wrong-tenant and raw-stream Redis ACL denials, and, when
   `VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL` and
   `VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL` are set, verifies internal
   stream forwarding and tenant dead-letter rejection. It is still not a
   replacement for the full two-tenant live canary matrix; it is the reusable
   per-tenant building block used before the final matrix and dashboard/load
   evidence.

   Future tenant matrix form:

   ```powershell
   $env:VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL = "<Tenant One rediss URL from approved handoff>"
   $env:VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL = "<Tenant Two rediss URL from approved handoff>"

   pnpm run check:redis-publisher-live-canary -- --run-live `
     --tenant-matrix-file artifacts/redis-publisher/<run-id>/tenant-matrix.json `
     --dashboard-evidence-ref OPS-1234 `
     --external-load-proof-evidence-ref OPS-5678
   ```

   The helper writes live canary result and evidence JSON under
   `artifacts/redis-publisher/<run-id>/`. It requires Redis URLs in environment
   variables, never command arguments, and its output records stream/message ids
   plus non-secret evidence refs only. It proves the configured accepted writes through
   internal stream visibility, proves wrong-tenant/raw-stream Redis ACL denial,
   and proves bridge payload-tenant rejection through the tenant dead-letter
   stream. It also writes `dashboardProofTokens` into
   `redis-publisher-live-canary-result.json`; those tokens are the safe
   `source_message_id` values that the dashboard/API proof helper uses to avoid
   manual copy/paste. Dashboard/API tenant visibility and external load proof
   still need operator evidence refs because they are product/runtime proofs
   outside the Redis stream write itself. If those later refs are not passed on
   the first run, the helper can still leave the result artifact behind while
   exiting non-zero to preserve the release gate.

   Operator helper for the dashboard/API visibility portion of the matrix:

   ```powershell
   pnpm run check:redis-publisher-dashboard-visibility-proof -- `
     --kgf-response artifacts/redis-publisher/<run-id>/kgf-dashboard-or-api-response.json `
     --pukalakkatt-response artifacts/redis-publisher/<run-id>/pukalakkatt-dashboard-or-api-response.json `
     --live-canary-result artifacts/redis-publisher/<run-id>/redis-publisher-live-canary-result.json `
     --evidence-ref evidence://ops/redis/<run-id>/dashboard-api-tenant-visibility-proof `
     --out artifacts/redis-publisher/<run-id>/redis-publisher-dashboard-proof-result.json
   ```

   `tools/quality/redis-publisher-dashboard-visibility-proof.mjs` checks
   reviewed dashboard/API response artifacts after the Redis-path canaries have
   run. It reads the KGF and Pukalakkatt canary tokens from the live canary
   result file. The KGF response must contain the KGF canary token and must not
   contain the Pukalakkatt token. The Pukalakkatt response must contain the
   Pukalakkatt token and must not contain the KGF token. Manual
   `--kgf-canary-token` and `--pukalakkatt-canary-token` values remain a fallback
   only when the live canary result is not available. The helper writes the
   `redis-publisher-dashboard-proof-result.json` file consumed by the finalizer.
   Store only reviewed response artifacts and non-secret canary markers; do not
   store session cookies, bearer tokens, Redis URLs, passwords, or raw private
   payloads in those files.

   Future tenant dashboard response matrix form:

   ```powershell
   pnpm run check:redis-publisher-dashboard-visibility-proof -- `
     --tenant-response tenantOne=artifacts/redis-publisher/<run-id>/tenant-one-dashboard-or-api-response.json `
     --tenant-response tenantTwo=artifacts/redis-publisher/<run-id>/tenant-two-dashboard-or-api-response.json `
     --live-canary-result artifacts/redis-publisher/<run-id>/redis-publisher-live-canary-result.json `
     --evidence-ref evidence://ops/redis/<run-id>/dashboard-api-tenant-visibility-proof `
     --out artifacts/redis-publisher/<run-id>/redis-publisher-dashboard-proof-result.json
   ```

   In dashboard response matrix mode, each `--tenant-response <key>=<file>`
   key must match a `dashboardProofTokens` key from the live canary result. The
   helper checks that each tenant response contains its own canary token and
   does not contain any other configured tenant's canary token. This keeps the
   dashboard/API proof generic for future tenants while the KGF and Pukalakkatt
   flags remain the current release defaults.

   The top-level evidence workflow is generic too. KGF and Pukalakkatt are only
   the current release defaults. For any future tenant pair or larger tenant
   matrix, pass the same tenant matrix to the workflow so it asks for the
   matrix Redis URL env vars and matrix dashboard response files instead of
   hard-coded tenant names:

   ```powershell
   pnpm run check:redis-publisher-evidence-workflow -- `
     --run-id <run-id> `
     --tenant-matrix-file artifacts/redis-publisher/<run-id>/tenant-matrix.json `
     --evidence-ref evidence://ops/redis/<run-id>/dashboard-api-tenant-visibility-proof
   ```

   If the external connectivity proof result is read from a temporary or
   external review location, also pass
   `--external-connectivity-proof-artifact <safe-artifact-path-or-ref>` so the
   final evidence file records a stable non-secret artifact reference. The
   workflow rejects unsafe refs before printing the finalizer command.

   If dashboard response file names do not match the matrix defaults, provide
   explicit response paths:

   ```powershell
   pnpm run check:redis-publisher-evidence-workflow -- `
     --run-id <run-id> `
     --tenant-matrix-file artifacts/redis-publisher/<run-id>/tenant-matrix.json `
     --tenant-response tenantOne=artifacts/redis-publisher/<run-id>/tenant-one-response.json `
     --tenant-response tenantTwo=artifacts/redis-publisher/<run-id>/tenant-two-response.json `
     --evidence-ref evidence://ops/redis/<run-id>/dashboard-api-tenant-visibility-proof
   ```

10. Record external publisher load proof before releasing vendor credentials for
    high-rate publishers.

    This is a credential-release gate, not a requirement to route trusted
    internal Veyviz services through the external gateway. Record external
    publisher load proof only for the external gateway/bridge path that vendors
    or other untrusted publishers will use.

    Minimum evidence:

    ```text
    Expected tenant and camera/event rate.
    Whether the traffic is high-rate occupancy or another per-millisecond telemetry path.
    Gateway, bridge, and Redis runtime sizing used during the proof.
    Bridge batch/block settings used during the proof.
    Observed publish-to-visibility latency and error/rejection counts.
    Decision: external path accepted, micro-batched, scaled with reviewed worker design, or moved to trusted internal path.
    ```

    The activation preflight records this proof through
    `--external-load-proof-evidence <reference>`. The activation plan includes a
    final `record external publisher load proof` step. Vendor credential release
    is not ready for high-rate external publishers until the JSON output shows
    `externalLoadProofSummary.evidenceReady=true` and
    `vendorCredentialReleaseSummary.requiredEvidenceBeforeRelease` includes
    `external publisher load proof recorded for high-rate occupancy path`.

    Operator helper for the external Redis gateway/bridge load proof:

    ```powershell
    $env:VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL = "<publisher rediss URL from approved handoff>"
    $env:VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL = "<operator internal Redis read URL>"
    $env:VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE = "<path to veyviz-redis-ca.crt>"

    pnpm run check:redis-publisher-load-proof -- --run-live `
      --tenant-id pukalakkatt-builders `
      --stream img:stream `
      --event-count 1000 `
      --batch-size 50 `
      --camera-count 100 `
      --target-rate-per-sec 250 `
      --max-p95-visibility-ms 1000 `
      --max-error-rate 0.01
    ```

   The helper publishes tenant-prefixed `XADD` events with
   `publisher_username`, waits for matching `source_message_id` values on the
   internal stream, and records event count, camera count, batch size, target
   rate, observed visibility count, error rate, ack latency, and
   publish-to-visibility latency. It writes
   `artifacts/redis-publisher/<run-id>/redis-publisher-load-proof-result.json`
   and emits an `evidence://ops/redis/<run-id>/external-load-proof` reference
   only when the configured latency and error-rate thresholds pass. Redis URLs
   stay in operator environment variables and are not written to the result.

11. Build the final Redis publisher evidence file from the reviewed live
    result artifacts.

    Use `tools/quality/redis-publisher-evidence-finalize.mjs` through the
    package script after the external connectivity proof, Redis-path canary,
    dashboard/API visibility proof, and external load proof are complete.
    Preferred input is a reviewed
    `redis-publisher-dashboard-proof-result.json` artifact whose `ok` field is
    `true` and whose `evidenceRef` points to the dashboard/API tenant visibility
    proof:

    ```json
    {
      "suite": "redis-publisher-dashboard-visibility-proof",
      "ok": true,
      "liveCanaryRunId": "<canary-run-id>",
      "evidenceRef": "evidence://ops/redis/<dashboard-run-id>/dashboard-api-tenant-visibility-proof",
      "checks": [
        { "name": "live canary dashboard proof tokens loaded", "ok": true },
        { "name": "KGF dashboard/API sees KGF Redis-origin canary only", "ok": true },
        { "name": "Pukalakkatt dashboard/API sees Pukalakkatt Redis-origin canary only", "ok": true },
        { "name": "Dashboard/API cross-tenant canary absence proved", "ok": true }
      ]
    }
    ```

    ```powershell
    pnpm run check:redis-publisher-evidence-finalize -- `
      --external-connectivity-proof-result artifacts/redis-publisher/<run-id>/redis-publisher-external-connectivity-proof.json `
      --live-canary-result artifacts/redis-publisher/<canary-run-id>/redis-publisher-live-canary-result.json `
      --load-proof-result artifacts/redis-publisher/<load-run-id>/redis-publisher-load-proof-result.json `
      --dashboard-proof-result artifacts/redis-publisher/<dashboard-run-id>/redis-publisher-dashboard-proof-result.json `
      --out artifacts/redis-publisher/<release-run-id>/redis-publisher-evidence-final.json
    ```

    Manual fallback is still supported when the dashboard/API visibility proof
    lives in an external ticket or log bundle rather than a local result file:

    ```powershell
    pnpm run check:redis-publisher-evidence-finalize -- `
      --external-connectivity-proof-result artifacts/redis-publisher/<run-id>/redis-publisher-external-connectivity-proof.json `
      --live-canary-result artifacts/redis-publisher/<canary-run-id>/redis-publisher-live-canary-result.json `
      --load-proof-result artifacts/redis-publisher/<load-run-id>/redis-publisher-load-proof-result.json `
      --dashboard-evidence-ref OPS-1234 `
      --out artifacts/redis-publisher/<release-run-id>/redis-publisher-evidence-final.json
    ```

    The finalizer fails closed if the external connectivity proof result is
    missing or did not pass, if any of the Redis-path canary refs are missing,
    if the load proof result did not pass, if a supplied dashboard proof result
    did not pass, if the dashboard proof suite name is not
    `redis-publisher-dashboard-visibility-proof`, if any dashboard proof check
    is missing or failed, if `dashboard-api-tenant-visibility-proof` is missing,
    or if any ref looks like a credential-bearing URL or secret. It writes one
    preflight-ready JSON file containing all tenant-isolation canary refs, the
    external connectivity proof artifact, and the external load-proof ref.

    The final evidence file includes `tenantIsolationCanaryRequirements`. For
    the current release defaults this list contains the KGF and Pukalakkatt
    canary ids. For a future `--tenant-matrix-file` run, the finalizer derives
    the required tenant valid-write canary ids from the live canary result, so
    preflight validates the matrix tenant ids instead of requiring KGF or
    Pukalakkatt-specific names.

    Validate the final file with the activation preflight before any credential
    handoff:

    ```powershell
    pnpm run check:redis-publisher-activation-preflight -- --report-only `
      --values deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
      --values deploy/helm/veyviz-hub/vevyiz-tenants-redis-publisher-activation.yaml `
      --evidence-file artifacts/redis-publisher/<release-run-id>/redis-publisher-evidence-final.json
    ```

## Rollback / Deactivation

If Helm activation succeeds but strict preflight or tenant-isolation canaries fail,
do not share vendor credentials. Disable Redis publisher runtime through Helm and
record report-only preflight output after the rollback:

```powershell
helm upgrade vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --set redisPublisherBridge.enabled=false `
  --set redisPublisherGateway.enabled=false `
  --set redisPublisherGateway.tailscale.enabled=false `
  --atomic `
  --wait `
  --timeout 10m

pnpm run check:redis-publisher-activation-preflight -- --report-only
```

## PKI Recovery

The live `internal-http-pki` secret can predate the Redis publisher gateway. If it
is preserved without `redis-publisher-gateway.crt` and
`redis-publisher-gateway.key`, the Helm chart fails before rendering the enabled
gateway. Treat this as an activation blocker, not as a reason to patch workloads.

Use the key-name-only helper first. It reads the live Kubernetes secret, prints
only the key names/status, and exits non-zero while required gateway PKI keys
are missing. Do not print secret data, PEM blocks, base64 values, or private
keys into logs:

```powershell
powershell -File tools/deploy/check-redis-publisher-gateway-pki.ps1 -Json
```

Then classify which repair is possible from key names only:

```powershell
powershell -File tools/deploy/plan-redis-publisher-gateway-pki-repair.ps1 -Json
```

The repair plan has two important modes:

```text
append-signed-gateway-cert
full-rotation-required
```

`append-signed-gateway-cert` is allowed only when the existing
`internal-http-pki` material includes `internal-http-ca.key`. In that case an
operator-owned secret-material flow can sign `redis-publisher-gateway.crt` with
the existing CA and add only `redis-publisher-gateway.crt` plus
`redis-publisher-gateway.key`.

`full-rotation-required` means the existing CA private key is not available in
the Kubernetes Secret, so a valid Redis gateway cert cannot be appended from
that Secret alone. The solution is a controlled rotation or recreation of the
entire approved `internal-http-pki` secret for all internal HTTP services,
including `redis-publisher-gateway`, followed by restart/convergence checks for
the workloads that mount the secret.

Use the repeatable helper for that path:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/rotate-redis-publisher-internal-http-pki.ps1
```

The helper is intentionally a two-phase repair. First it applies the rotated
Secret. Then it runs a normal Helm upgrade with `redisPublisherBridge.enabled`,
`redisPublisherGateway.enabled`, and `redisPublisherGateway.tailscale.enabled`
still set to `false`. That second step makes Helm's successful release history
store the new `internal-http-pki` contents, so a later failed Redis activation
does not roll the PKI Secret back to the old no-Redis version.

Manual fallback, still key-name-only:

```powershell
kubectl -n vevyiz-tenants get secret internal-http-pki `
  -o jsonpath="{.metadata.name}{'\n'}"

kubectl -n vevyiz-tenants get secret internal-http-pki `
  -o go-template='{{range $k,$v := .data}}{{$k}}{{"\n"}}{{end}}'
```

Confirm these key names are present before enabling the gateway:

```text
internal-http-ca.crt
node-extra-ca-bundle.crt
redis-publisher-gateway.crt
redis-publisher-gateway.key
```

If the gateway cert/key are missing, take an approved sealed backup of the
existing `internal-http-pki` secret before any rotation or recreation. The backup
must be stored in the operator-approved secret archive, not Git, chat, tickets,
or shell history.

Before changing PKI material, prove the failure path with a server-side dry run:

```powershell
helm upgrade vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --set redisPublisherGateway.enabled=true `
  --set redisPublisherGateway.tailscale.enabled=true `
  --dry-run=server `
  --hide-secret
```

Then follow the repair mode from
`tools/deploy/plan-redis-publisher-gateway-pki-repair.ps1`. If it reports
`append-signed-gateway-cert`, add a Redis gateway cert/key signed by the
existing CA. If it reports `full-rotation-required`, recreate or rotate all
approved internal HTTP PKI material in one maintenance action so the preserved
`internal-http-pki` contains cert/key pairs for every existing service plus
`redis-publisher-gateway`; prefer
`tools/deploy/rotate-redis-publisher-internal-http-pki.ps1` so Helm adopts the
new Secret before runtime activation. After the new key names exist, rerun:

```powershell
pnpm run check:redis-publisher-activation-preflight -- --report-only
```

Do not enable `redisPublisherGateway.enabled=true` in a real `helm upgrade`
until the preflight reports both `redis-publisher-gateway.crt` and
`redis-publisher-gateway.key` as present.

## Vendor Handoff

Example handoff values:

```sh
REDIS_HOST=veyviz-tenants-redis-publisher.tail4507f4.ts.net
REDIS_PORT=16379
REDIS_DB=0
REDIS_USERNAME=redis_vendor_ai_prod_writer
REDIS_PASSWORD=<shown-once-password>
REDIS_TLS=true
REDIS_CA_CERT=veyviz-redis-ca.crt
ALLOWED_STREAMS=tenant:<tenantId>:analytics:lnpr,tenant:<tenantId>:img:stream
```

Every external `XADD` must include `publisher_username` with the Redis
publisher username from the handoff. Redis ACL proves which connection is
allowed to write the key; `publisher_username` lets `redis-publisher-bridge`
map the stream entry back to the registered publisher while reading Redis
Streams.

Python example:

```python
import json
import redis

tenant_id = "tenant-a"

client = redis.Redis.from_url(
    "rediss://redis_vendor_ai_prod_writer:<shown-once-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0",
    ssl_ca_certs="veyviz-redis-ca.crt",
)

payload = {
    "kind": "lnpr_data",
    "tenant_id": tenant_id,
    "camera_id": "cam-01",
    "agent_id": "site-edge-agent",
    "eventId": "vendor-event-001",
    "sourceSystem": "vendor-ai",
    "ts": 1770000000000,
    "data": [{"plate_text": "KL07AB1234", "confidence": 0.94}],
}

client.xadd(
    f"tenant:{tenant_id}:analytics:lnpr",
    {
        "publisher_username": "redis_vendor_ai_prod_writer",
        "meta": json.dumps(payload),
    },
)
```

## Operator Rule

Do not give vendors internal Redis URLs or raw stream names. If the Redis publisher gateway, ACL sync, and bridge are not active, use the normal `/ingest-api` mTLS endpoints instead.
