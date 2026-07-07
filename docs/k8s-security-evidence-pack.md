# Kubernetes Security Evidence Pack

## Scope

This pack summarizes security posture evidenced by the Kubernetes migration
ADRs and base scaffolds in this branch. It is design and manifest-scaffold
evidence only. It does not claim certification, audit attestation, production
readiness, or live cluster proof.

Reviewed sources:

- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `deploy/k8s/base/security/**`
- `deploy/k8s/base/connectivity/**`
- `deploy/k8s/base/external-ingest/**`
- `deploy/k8s/base/live-video/**`

## 1. WIF And Secret Manager Posture

ADR-007 sets Workload Identity Federation for GKE as the normal pod identity
path for Google Cloud API access, with Google Cloud Secret Manager as the source
of truth for application secrets. The scaffold mirrors that intent in
`deploy/k8s/base/security/workload-identity/workload-identity-profile.yaml` and
the service-account placeholders.

Evidence:

- `WorkloadIdentityProfile` uses provider `gke-workload-identity-federation`.
- Guardrails disallow service-account JSON keys, node service account use for
  application access, project-wide editor, project-wide Secret Manager accessor,
  and a default shared Google service account.
- Workload groups map named Kubernetes service accounts to scoped Google access
  intent, such as web-only secrets, API signing secrets, Cloud SQL client access
  for Keycloak or forensics, media credential access, and Velero backup access.
- Service accounts use templated `iam.gke.io/gcp-service-account` annotations
  and `workload-identity.veyviz.com/no-json-key: "true"`.
- `SecretManagerDeliveryProfile` sets `sourceOfTruth` to
  `google-secret-manager`, prefers CSI file mounts, allows ExternalSecret sync
  only when an app needs env vars or Kubernetes Secret refs, and requires
  generated Kubernetes Secrets to carry `velero.io/exclude-from-backup: "true"`.
- External ingest and live-video SecretProviderClass resources use templated
  Secret Manager resource names and set
  `secrets.veyviz.com/no-live-secret-values` to `"true"`.

Posture:

- Intended access is per workload, per environment/cell, and least privilege.
- Real secret values are not meant to be committed, rendered into ConfigMaps, or
  captured by Velero backups.
- Current manifests are placeholders, not proof that IAM bindings exist in a
  cluster.

## 2. RBAC Posture

The reviewed base contains service-account identity scaffolds and hardened pod
defaults, but no concrete Kubernetes RBAC Role, RoleBinding, ClusterRole, or
ClusterRoleBinding manifests in the requested paths.

Evidence:

- External ingest declares separate `ingest-bootstrap` and `ingest-api` service
  accounts with WIF templates and no JSON key posture.
- Live video declares service accounts for media workloads such as `vernemq` and
  `mediamtx`, with WIF templates and no JSON key posture.
- External ingest and live-video workload specs set
  `automountServiceAccountToken` to `false`.
- Workload specs use non-root pod contexts and container hardening such as
  `allowPrivilegeEscalation: false`, dropped capabilities, seccomp runtime
  default, and read-only root filesystems where workload behavior allows it.
- ADR-007 says `runtime-config-controller` should prefer Kubernetes RBAC only,
  adding Secret Manager access only if unavoidable.

Posture:

- Current evidence supports identity separation and reduced token exposure.
- Namespace-scoped Kubernetes API permissions remain an overlay/controller task.
- RBAC cannot yet be treated as implemented least-privilege proof.

## 3. Network Separation

ADR-005 defines connectivity as tenant deployment-profile intent with separate
shared-tier and premium-cell behavior. The connectivity base captures the
allowed modes: `tailscale`, `customer-vpn`, `dual`, and `public-mtls`.

Evidence:

- Shared tier allows `tailscale` and `public-mtls`, defaults to `tailscale`,
  denies customer LAN routes, denies direct cloud-to-DVR pull, and denies public
  raw RTSP, raw MQTT, and Redis exposure.
- Premium cell allows `tailscale`, `customer-vpn`, `dual`, and `public-mtls`,
  defaults to `tailscale`, permits customer LAN routing only after review, and
  keeps private media publish and private MQTT as defaults.
- External ingest network policy admits traffic only from namespaces labeled
  `machine-ingress` or `private-access-gateway`, plus selected API gateway
  pods, on ports `3101` and `3102`.
- Live video ingress policy separates API gateway browser/control traffic,
  private machine/media traffic, live-video internal traffic, and TURN edge
  traffic by source selectors and ports.
- Live video egress policy is bounded to DNS, named internal control/media
  dependencies, and a placeholder Secret Manager/WIF egress surface.

Posture:

- Network intent separates browser/control-plane, machine ingest, private
  machine/media, TURN edge, internal media, and data-store surfaces.
- Redis, databases, raw MQTT, and raw RTSP publish are denied as public
  surfaces in the reviewed scaffolds.
- Policy is scaffold-level evidence until rendered overlays and cluster
  enforcement are validated.

## 4. Public/Browser Vs Machine/mTLS Separation

ADR-005 keeps human browser auth and machine auth as separate trust boundaries.
Public HTTPS is for human users, OIDC, browser APIs, browser websockets,
connector bootstrap, and browser playback APIs. Machine mTLS uses a separate
machine ingress surface when public mTLS is selected.

Evidence:

- `external-ingest-machine-ingress-binding` separates from public browser
  ingress and private machine media, sets `browserHostReuseAllowed: false`, and
  sets `humanAuthAllowed: false`.
- `/ingest-bootstrap` and `/ingest-api` routes require `service-client-mtls`
  and disallow public browser hosts.
- For `public-mtls`, machine ingress requires a client certificate, WAF policy,
  rate-limit policy, request-size limit, and a separate machine hostname.
- `ServiceClientCaBindingProfile` requires tenant-bound client certificates,
  disallows browser hosts from using the machine CA, and keeps enrollment,
  rotation, and revocation marked as not yet implemented.
- Selective Istio placeholders include a `public-mtls-machine-auth-boundary`
  and keep it separate from human OIDC auth.

Posture:

- Browser and machine routes are intentionally split by route, hostname class,
  auth surface, and policy intent.
- Current state is an explicit boundary design, not a certificate lifecycle or
  live gateway proof.

## 5. Private Media Posture

ADR-005 sets the default media pattern as connector local-pull plus private push
to Kubernetes private media ingress, with short-lived RTSP tickets for publish
and read access. The live-video base preserves that private-first design.

Evidence:

- `live-video-private-media-ingress-placeholders` sets `exposure: private` and
  `defaultConnectivityMode: tailscale`.
- Route intents cover connector signaling, connector RTSP publish, machine RTSP
  read, and connector MQTT over TLS, all with `publicByDefault: false`.
- RTSP publish uses `short-lived-publish-ticket-plus-device-identity`.
- RTSP read uses `short-lived-read-ticket`.
- MQTT uses `device-certificate-plus-runtime-acl`.
- The public HTTPS route consumer allows browser signaling/websocket surfaces
  but sets raw RTSP publish, raw MQTT, and TURN on HTTPS gateway to false.
- TURN has a separate edge profile and explicitly stays off the public HTTPS
  gateway.

Posture:

- Customer cameras and DVRs remain behind the customer LAN in the target model.
- Shared-tier customer LAN routing and direct cloud-to-DVR pull are denied.
- Premium direct pull is only a reviewed exception, not a default.

## 6. No Real Secret Policy

The base is intended to carry templates, resource names, and delivery intent,
not real secret values or real cloud bootstrap material.

Evidence:

- Security README states the base does not define real secret names, secret
  values, service-account keys, project IDs, or cluster bootstrap.
- Secret delivery guardrails disallow secret values in GitOps, ConfigMaps, and
  Velero backups.
- External ingest binding forbids literal secret values, service-account JSON
  key paths, public Redis hosts, public raw RTSP listeners, and public raw MQTT
  listeners in overlays.
- Live video service pack forbids real secret values, real hostnames, real public
  IPs, real VPN routes, and real Tailscale keys in the base.
- SecretProviderClass resources use `<project-id>`, `<env>`,
  `<cell-or-tier>`, `<name>`, and `<version>` placeholders.

Posture:

- Real secrets belong in Secret Manager.
- Kubernetes Secrets are only generated delivery/cache objects when needed.
- Secret values must not appear in annotations, logs, ConfigMaps, ADRs, runbooks,
  or GitOps repositories.

## 7. Backup And Velero Posture

ADR-007 defines Velero as a cluster object and selected non-database PV recovery
tool, not the authoritative backup for databases, object payloads, Redis
business data, or secrets.

Evidence:

- ADR-007 says Velero backs up namespaces, service accounts, RBAC, workloads,
  services, ingress/gateway resources, NetworkPolicies, non-secret ConfigMaps,
  selected CRDs, custom resources, and selected non-database PVCs.
- ADR-007 excludes Secret Manager secret values, service-account tokens,
  service-account JSON keys, Cloud SQL data, managed MongoDB data, GCS object
  payloads, Redis business data, and authoritative self-managed database PV
  restore from Velero scope.
- `WorkloadIdentityProfile` gives `velero` backup bucket and volume snapshot
  access only, with Secret Manager access set to `none`.
- Secret delivery profile and ExternalSecret placeholders label generated
  Kubernetes Secrets with `velero.io/exclude-from-backup: "true"`.
- ADR-007 keeps native restore paths for Cloud SQL PostgreSQL, managed MongoDB,
  GCS object data, Redis recreate/flush behavior, and Secret Manager version
  rollback.

Posture:

- Cluster recovery and data recovery are intentionally separate.
- Velero evidence is design/scaffold evidence; no Velero deployment, backup
  storage location, IAM binding, or restore drill artifact is present in the
  reviewed base.

## 8. Known Gaps

- Most reviewed Kubernetes resources are marked `implementationState` as
  `placeholder-only`.
- Gateway API, ingress controller, certificate automation, mTLS policy, machine
  certificate enrollment, rotation, and revocation are not implemented in the
  base.
- No concrete RBAC Role, RoleBinding, ClusterRole, or ClusterRoleBinding
  manifests are present in the requested paths.
- IAM bindings, Secret Manager IAM conditions, backup bucket IAM, and live WIF
  audit evidence are not included in this source pack.
- Velero deployment manifests, BackupStorageLocation, schedules, restore drill
  logs, and native datastore restore drill logs are not included in this source
  pack.
- Selective Istio policy resources are placeholders. Cluster-wide STRICT mTLS is
  explicitly prohibited, and per-boundary STRICT mTLS still requires smoke-test
  evidence.
- Public mTLS and private connectivity modes still need final edge
  implementation, tenant route inventory, firewall allowlists, DNS ownership,
  and operational runbooks.
- Live video and external ingest do not include production hostnames, public IPs,
  Tailscale keys, VPN routes, or real secret versions.
- Existing platform prose outside this pack may contain stale migration notes;
  this pack treats ADR-005 and ADR-007 as the current source decisions.

## 9. Evidence Commands

Run from the repository root.

```powershell
git branch --show-current
git status --short --branch
```

List the evidence source files:

```powershell
Get-ChildItem -File -Recurse docs\adr\ADR-005-connectivity-and-ingress-model.md, docs\adr\ADR-007-security-platform-wif-secrets-istio-velero.md, deploy\k8s\base\security, deploy\k8s\base\connectivity, deploy\k8s\base\external-ingest, deploy\k8s\base\live-video | Select-Object -ExpandProperty FullName
```

Check WIF and Secret Manager posture:

```powershell
Get-ChildItem -File -Recurse deploy\k8s\base\security, deploy\k8s\base\external-ingest, deploy\k8s\base\live-video | Select-String -Pattern 'gke-workload-identity-federation|iam.gke.io/gcp-service-account|no-json-key|google-secret-manager|SecretProviderClass|ExternalSecret|velero.io/exclude-from-backup'
```

Check RBAC and service-account posture:

```powershell
Get-ChildItem -File -Recurse deploy\k8s\base\security, deploy\k8s\base\external-ingest, deploy\k8s\base\live-video | Select-String -Pattern 'kind:\s*(ServiceAccount|Role|RoleBinding|ClusterRole|ClusterRoleBinding)|automountServiceAccountToken|runAsNonRoot|allowPrivilegeEscalation|readOnlyRootFilesystem|seccompProfile'
```

Check network and route separation:

```powershell
Get-ChildItem -File -Recurse deploy\k8s\base\connectivity, deploy\k8s\base\external-ingest, deploy\k8s\base\live-video | Select-String -Pattern 'NetworkPolicy|publicHttps|machine-ingress|private-machine-media|public-mtls|rawRtsp|rawMqtt|redisDirect|browserHostReuseAllowed|humanAuthAllowed|publicByDefault'
```

Check Velero and backup posture:

```powershell
Get-ChildItem -File -Recurse docs\adr, deploy\k8s\base\security | Select-String -Pattern 'Velero|velero|backup|restore|exclude-from-backup|Secret Manager|Cloud SQL|MongoDB|Redis'
```

Check this evidence pack for accidental real secrets or project IDs:

```powershell
$patterns = @(
  '<real-project-id>',
  ('AI' + 'za'),
  ('AK' + 'IA'),
  ('AS' + 'IA'),
  'BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY',
  'password\s*[:=]\s*[^<\s]',
  'secret\s*[:=]\s*[^<\s]',
  'token\s*[:=]\s*[^<\s]'
)
Select-String -Path docs\k8s-security-evidence-pack.md -Pattern $patterns -CaseSensitive:$false
```

Whitespace check before commit:

```powershell
git diff --check
```
