# Kubernetes Rollback Proof Plan

## Purpose

This document defines the rollback proof plan for the Veyviz GKE Greenfield
Enterprise Handover Candidate.

It is a proof plan, not completed rollback proof. A rollback is proven only when
the operator runs the commands in a real greenfield or pilot environment,
captures evidence, and records pass/fail results.

## Scope

In scope:

- Greenfield GKE dev or pilot rollback.
- Tenant or cell overlay disablement.
- Public HTTPS and machine ingress rollback.
- Runtime-config-controller suspend or scale-down path.
- ConfigMap generation rollback.
- Platform-core health checks after rollback.
- Verification that unintended machine ingress is closed.

Out of scope:

- Production cutover rollback unless a live GKE cutover has occurred.
- Data migration rollback. This candidate has no data migration.
- VM or Compose decommissioning.
- Destructive cleanup of databases, buckets, secrets, or clusters.
- Customer DNS changes without operator approval.

## Required Operator Inputs

| Input | Placeholder |
| --- | --- |
| Kubernetes context | `<GKE_OR_PILOT_CONTEXT>` |
| Environment profile | `<ENV_PROFILE>` |
| Cell name | `<CELL_NAME>` |
| Tenant id | `<TENANT_ID>` |
| App hostname | `<APP_HOSTNAME>` |
| Previous ingress target | `<PREVIOUS_INGRESS_TARGET>` |
| GKE ingress target | `<GKE_INGRESS_TARGET>` |
| Runtime-config namespace | `<RUNTIME_CONFIG_NAMESPACE>` |
| Platform-core namespace | `<PLATFORM_CORE_NAMESPACE>` |
| Machine ingress namespace | `<MACHINE_INGRESS_NAMESPACE>` |
| Rollback approver | `<ROLLBACK_APPROVER>` |

No real project IDs, hostnames, static IPs, secret values, or customer
identifiers should be committed to this repository.

## Rollback Decision Gate

Rollback can start only after all checks below are true.

| Gate | Required evidence | Pass criteria |
| --- | --- | --- |
| Approver named | `artifacts/k8s-rollback/<RUN_ID>/approval.md` | `<ROLLBACK_APPROVER>` is recorded. |
| Current route captured | `artifacts/k8s-rollback/<RUN_ID>/pre-route.txt` | Active route points to `<GKE_INGRESS_TARGET>` before rollback. |
| Previous route known | `artifacts/k8s-rollback/<RUN_ID>/previous-route.txt` | Previous route target is documented as `<PREVIOUS_INGRESS_TARGET>`. |
| Tenant overlay identified | `artifacts/k8s-rollback/<RUN_ID>/tenant-overlay.txt` | Tenant or cell overlay path is known. |
| Runtime config mode known | `artifacts/k8s-rollback/<RUN_ID>/runtime-config-before.json` | Current mode is captured before suspend. |
| No destructive data step | `artifacts/k8s-rollback/<RUN_ID>/scope.md` | Rollback excludes database, bucket, and secret deletion. |

## Rollback Flow

### 1. Stop Routing To GKE

Goal: stop sending user or machine traffic to the new GKE path.

Placeholder checks:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<MACHINE_INGRESS_NAMESPACE>" get gateway,httproute,service,endpoints -o wide
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<PLATFORM_CORE_NAMESPACE>" get gateway,httproute,service,endpoints -o wide
```

Operator-owned route action:

```powershell
# Example only. Use the approved DNS, Gateway, load balancer, or GitOps control.
# Do not run against production without rollback approval.
Set-Content -Path "artifacts/k8s-rollback/<RUN_ID>/route-action.txt" -Value "Route <APP_HOSTNAME> away from <GKE_INGRESS_TARGET> to <PREVIOUS_INGRESS_TARGET>."
```

Pass criteria:

- Browser route no longer resolves or routes to the GKE ingress target.
- Machine ingress route no longer accepts tenant traffic through the GKE path.
- No public raw RTSP, raw MQTT, Redis, MongoDB, or PostgreSQL route is created
  during rollback.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/route-action.txt`
- `artifacts/k8s-rollback/<RUN_ID>/dns-after.txt`
- `artifacts/k8s-rollback/<RUN_ID>/gateway-after.yaml`

### 2. Restore Previous Ingress Path

Goal: restore the pre-GKE ingress path for browser/control-plane traffic.

Placeholder checks:

```powershell
Resolve-DnsName "<APP_HOSTNAME>"
curl.exe -k -I "https://<APP_HOSTNAME>/login"
curl.exe -k -I "https://<APP_HOSTNAME>/api/healthz"
```

Pass criteria:

- `<APP_HOSTNAME>` resolves to the approved previous target.
- `/login` responds through the previous ingress path.
- `/api/healthz` responds through the previous ingress path.
- OIDC and browser routes are restored before machine routes are re-enabled.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/dns-restore.txt`
- `artifacts/k8s-rollback/<RUN_ID>/previous-ingress-health.txt`

### 3. Disable Tenant Or Cell Overlay

Goal: prevent GitOps or manual re-apply from restoring the GKE tenant path.

GitOps placeholder action:

```powershell
# Example only. Use the private environment repo or reviewed overlay process.
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n argocd get applications
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n argocd patch application "<TENANT_ID>-<CELL_NAME>" --type merge -p '{"spec":{"syncPolicy":null}}'
```

Direct overlay placeholder action:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<PLATFORM_CORE_NAMESPACE>" scale deployment web --replicas=0
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<PLATFORM_CORE_NAMESPACE>" scale deployment api-gateway-core --replicas=0
```

Pass criteria:

- Tenant or cell sync is disabled or suspended.
- Platform-core GKE workloads stop serving traffic.
- Disablement is reversible and documented.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/gitops-suspend.txt`
- `artifacts/k8s-rollback/<RUN_ID>/platform-core-scale.txt`

### 4. Suspend Runtime-Config-Controller

Goal: stop new generated runtime config from being applied while preserving
current Kubernetes objects for analysis.

Preferred suspend action:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" get configmap runtime-config-request -o json > artifacts/k8s-rollback/<RUN_ID>/runtime-config-request-before.json
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" patch configmap runtime-config-request --type merge -p '{"data":{"request.json":"{\"mode\":\"suspend\"}"}}'
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" get configmap runtime-config-status -o json > artifacts/k8s-rollback/<RUN_ID>/runtime-config-status-after-suspend.json
```

Scale-down fallback:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" scale deployment runtime-config-controller --replicas=0
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" rollout status deployment/runtime-config-controller --timeout=120s
```

Pass criteria:

- Controller mode is `suspend`, or controller replicas are `0`.
- Existing generated ConfigMaps remain available for audit.
- No Docker socket, dockerode, or Compose restart path is involved.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/runtime-config-request-before.json`
- `artifacts/k8s-rollback/<RUN_ID>/runtime-config-status-after-suspend.json`
- `artifacts/k8s-rollback/<RUN_ID>/runtime-config-scale.txt`

### 5. Restore Previous ConfigMap Generation

Goal: restore the last known-good generated runtime ConfigMaps if the pilot
rollback keeps GKE workloads running for diagnosis or limited internal use.

Placeholder export:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" get configmap runtime-config-mqtt-acl -o yaml > artifacts/k8s-rollback/<RUN_ID>/runtime-config-mqtt-acl-before.yaml
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" get configmap runtime-config-processor-cameras -o yaml > artifacts/k8s-rollback/<RUN_ID>/runtime-config-processor-cameras-before.yaml
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" get configmap runtime-config-live-transcoder-cameras -o yaml > artifacts/k8s-rollback/<RUN_ID>/runtime-config-live-transcoder-cameras-before.yaml
```

Placeholder restore:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" apply -f "artifacts/k8s-rollback/<RUN_ID>/last-known-good-runtime-config-mqtt-acl.yaml"
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" apply -f "artifacts/k8s-rollback/<RUN_ID>/last-known-good-runtime-config-processor-cameras.yaml"
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<RUNTIME_CONFIG_NAMESPACE>" apply -f "artifacts/k8s-rollback/<RUN_ID>/last-known-good-runtime-config-live-transcoder-cameras.yaml"
```

Pass criteria:

- Restored ConfigMaps have expected hash annotations.
- Processor rollout is either intentionally undone or intentionally suspended.
- Live-transcoder polling sees the restored manifest only if it remains running.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/runtime-config-restore.txt`
- `artifacts/k8s-rollback/<RUN_ID>/runtime-config-hash-check.txt`

### 6. Verify Platform-Core Health

Goal: confirm the restored previous path serves the app and GKE path is not the
active tenant route.

Placeholder checks:

```powershell
curl.exe -k -I "https://<APP_HOSTNAME>/login" > artifacts/k8s-rollback/<RUN_ID>/login-after-rollback.txt
curl.exe -k -I "https://<APP_HOSTNAME>/api/healthz" > artifacts/k8s-rollback/<RUN_ID>/health-after-rollback.txt
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<PLATFORM_CORE_NAMESPACE>" get deploy,svc,endpoints -o wide > artifacts/k8s-rollback/<RUN_ID>/gke-platform-core-after.txt
```

Pass criteria:

- Previous path `/login` and `/api/healthz` are reachable.
- GKE platform-core route is not receiving tenant traffic.
- Any scaled-down GKE deployment state is intentional and recorded.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/login-after-rollback.txt`
- `artifacts/k8s-rollback/<RUN_ID>/health-after-rollback.txt`
- `artifacts/k8s-rollback/<RUN_ID>/gke-platform-core-after.txt`

### 7. Verify Machine Ingress Is Not Accepting Traffic Unintentionally

Goal: prove connectors and machine paths do not keep writing to the rolled-back
GKE lane.

Placeholder checks:

```powershell
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<MACHINE_INGRESS_NAMESPACE>" get gateway,httproute,tlsroute,tcproute,udproute,service,endpoints -o wide > artifacts/k8s-rollback/<RUN_ID>/machine-ingress-after.yaml
kubectl --context "<GKE_OR_PILOT_CONTEXT>" -n "<MACHINE_INGRESS_NAMESPACE>" get networkpolicy -o yaml > artifacts/k8s-rollback/<RUN_ID>/machine-networkpolicy-after.yaml
```

Optional route probes from an approved test client:

```powershell
curl.exe -k -I "https://<MACHINE_INGRESS_HOSTNAME>/healthz" > artifacts/k8s-rollback/<RUN_ID>/machine-health-after.txt
```

Pass criteria:

- Public mTLS machine route is disabled or rejects unauthenticated traffic.
- Private machine/media routes are disabled or restricted to approved private
  paths.
- No raw RTSP publish, raw MQTT, Redis, MongoDB, or PostgreSQL route is public.
- No connector can keep publishing to the rolled-back GKE lane without an
  explicit operator decision.

Evidence:

- `artifacts/k8s-rollback/<RUN_ID>/machine-ingress-after.yaml`
- `artifacts/k8s-rollback/<RUN_ID>/machine-networkpolicy-after.yaml`
- `artifacts/k8s-rollback/<RUN_ID>/machine-health-after.txt`

## Rollback Pass/Fail Matrix

| Check | PASS | FAIL |
| --- | --- | --- |
| Browser route | `<APP_HOSTNAME>` reaches previous ingress path. | Host still routes to GKE unexpectedly. |
| API health | `/api/healthz` returns expected previous-path health. | Health fails or reaches wrong path. |
| Tenant overlay | GKE tenant/cell overlay is suspended or disabled. | GitOps keeps re-applying GKE route. |
| Runtime config | Controller is suspended or scaled down with generated state preserved. | Controller keeps applying new config. |
| ConfigMap generation | Last-known-good config is restored when required. | Hash mismatch or stale bad config remains active. |
| Machine ingress | Machine route is closed or restricted as intended. | GKE machine path still accepts unintended traffic. |
| Public exposure | No raw RTSP/MQTT/DB/Redis public exposure. | Any forbidden service is exposed. |
| Evidence | Artifacts are stored under `artifacts/k8s-rollback/<RUN_ID>/`. | Evidence missing or ambiguous. |

## What This Cannot Prove Without A Real Pilot

- Customer DNS TTL behavior under real registrar or DNS provider settings.
- Customer VPN or Tailscale route failback under real customer network
  conditions.
- Browser session behavior for active users during a real cutover.
- Connector retry and backoff behavior from real site networks.
- Media stream continuity for real DVR/NVR/camera traffic.
- Backup restore correctness. Use `docs/k8s-backup-restore-proof-plan.md` for
  that separate proof.
- Production rollback speed, unless timed in a production-like rehearsal.

## Handover Status

This rollback plan supports the Veyviz GKE Greenfield Enterprise Handover
Candidate. It does not prove production rollback until the operator executes the
plan in a live GKE dev, stage, or pilot environment and archives evidence.
