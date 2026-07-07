# GKE e2-standard-2 Cost Cell

This profile keeps Veyviz Hub on GKE, but runs the first low/no-usage UAT cell on one `e2-standard-2` node at idle instead of the current regional multi-pool shape.

## Current Live Result

As of the rev85 cost-cell rollout:

- Terraform plan is clean with this profile; live infrastructure matches the checked-in tfvars.
- One GKE node is running: `e2-standard-2` in `asia-south1-a`.
- The old VM `veyviz-hub-vm` is `TERMINATED`, not serving the product.
- Media and batch node pools are absent.
- Helm revision `85` is deployed with `values-cost-cell.yaml`.
- Keycloak uses a cost-cell `startupProbe` plus longer probe timeouts, because first boot on one tiny node can take longer than the premium-cell probe window.
- `https://hub.veyviz.com/api/healthz` returned HTTP `200` after the rollout.
- Fresh idle telemetry showed CPU around 33%, but memory around 94%. The main memory users are ClamAV and Keycloak, plus GKE system agents. That means this is a low/no-usage cost cell, not a comfortable production load cell.

## What Changes

- Terraform creates only the `app` node pool for this profile.
- The `app` node pool uses `e2-standard-2`, `min_node_count = 1`, `max_node_count = 4`, and `node_locations = ["asia-south1-a"]` for the current live cell.
- Terraform also overrides `edge_backend_neg_zones = ["asia-south1-a"]` so the global load balancers look for GKE NEGs in the same single zone as the cost-cell nodes.
- For a brand-new deployment, this zone can be changed. For this existing live cell, it must match the existing MongoDB persistent disk zone.
- The app pool uses `max_surge = 0` and `max_unavailable = 1` so GKE does not need extra temporary CPUs during the downsize.
- Helm uses the `cost-cell` runtime bundle profile with lower pod requests.
- Helm enables configurable HPAs for stateless product workloads. At idle every HPA stays at `1` replica. Under load, pods can scale out and then GKE Cluster Autoscaler can add more `e2-standard-2` nodes up to the Terraform `max_node_count`.
- HPAs in this profile use absolute CPU/memory targets such as `150m` CPU and `256Mi` memory instead of percentage-of-request targets. This prevents tiny pod requests from causing pointless scale-outs at idle.
- The always-on synthetic media proof publisher is disabled.
- App, media, and batch are still separate Kubernetes workloads. They are not separate VM/node pools in this profile.

## What "No Media/Batch Extra Node Pools" Means

Node pool means a group of GKE machines.

The full production shape can have:

- `app` pool for normal API/web workers.
- `media` pool for heavy live-video workloads.
- `batch` pool for background/batch jobs.

The cost-cell shape has only:

- `app` pool: one `e2-standard-2` node.

Media pods such as `mediamtx`, `vernemq`, `mqtt-bridge`, `signaling`, and `live-transcoder` still exist. They run as pods on the same node pool. If real camera load grows, this profile will hit CPU/memory limits sooner, and the correct next move is to raise `max_node_count`, use a larger machine type, or re-enable dedicated pools through Terraform.

## How Scaling Works In This Profile

There are two layers:

1. Pod scaling through Helm-created HPAs.
2. Node scaling through Terraform-created GKE node pool autoscaling.

At no usage:

```text
node pool: app
machine: e2-standard-2
zone: asia-south1-a
nodes: 1
pods: minimum replicas
```

When traffic arrives:

```text
HPA sees CPU/memory pressure -> creates more web/API/service pods
new pods do not fit on the current node -> GKE Cluster Autoscaler adds another e2-standard-2 node
load drops -> HPA scales pods down -> Cluster Autoscaler removes idle extra nodes
```

KEDA is not installed in this profile because the controller itself costs memory and the current day-one event sources do not need queue-driven scale-to-zero. VPA is not installed as a mutating controller because it can fight HPA and change requests on a node that is already tightly packed. If later evidence shows queue depth is the better signal, add KEDA through Helm as a separate optional profile instead of baking it into the idle cost-cell default.

To change the node ceiling later, edit only Terraform values:

```json
"max_node_count": 6
```

To change pod scaling later, edit only Helm values:

```yaml
autoscaling:
  hpa:
    workloads:
      web:
        minReplicas: 1
        maxReplicas: 4
        cpuAverageUtilization: 65
```

Do not change live Deployments directly with `kubectl edit` for permanent scaling. Those changes will disappear on the next Helm deploy.

## What The Media Proof Publisher Is

`media-proof-publisher` is a synthetic stream generator. It publishes fake RTSP streams so the Live page can be proven without real cameras.

Disabling the always-on publisher does not remove Live, MediaMTX, MQTT, signaling, stream tokens, or real camera support. It only stops burning idle CPU for fake camera streams. For UAT, start a bounded proof publisher job/run, test Live, then stop it again.

## Apply Terraform

Prerequisite:

- `E2_CPUS` quota in `asia-south1` must be at least `2`.
- Existing global CPU quota must allow the replacement operation. This profile sets `max_surge = 0` to avoid extra temporary CPUs during the downsize.

Run from `deploy/terraform/envs/prod`:

```powershell
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud auth print-access-token
terraform init
terraform plan `
  -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
terraform apply `
  -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
```

Expected node pool result:

```text
app: e2-standard-2, min 1, max 4, node location asia-south1-a, max surge 0
media: absent from this profile
batch: absent from this profile
```

## Apply Helm

Use the normal image digest values, plus `values-cost-cell.yaml`:

```powershell
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub `
  --namespace veyviz-prod `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f artifacts/image-release/<active-release>/helm-image-values.yaml
```

`values-cost-cell.yaml` must come after `values-premium-cell.yaml` so it can turn off the always-on media proof publisher.

The cost-cell values also make Tailscale the primary private Keycloak admin
path by rendering `Service/keycloak-admin-tailscale` with hostname
`keycloak-admin-prod`. This does not expose Keycloak publicly. It requires the
Tailscale Kubernetes operator to be installed in the cluster. Use
`kubectl port-forward svc/keycloak 18080:8080 -n veyviz-prod` as the fallback
admin path when the operator or tailnet access is unavailable.

## Verify Capacity

```powershell
kubectl get nodes -o wide
kubectl get node -o custom-columns=NAME:.metadata.name,CPU:.status.allocatable.cpu,MEMORY:.status.allocatable.memory
kubectl top nodes
kubectl top pods -n veyviz-prod --sort-by=memory
kubectl get deploy,sts -n veyviz-prod
```

The rendered cost-cell runtime bundle currently requests about `1100m` CPU and `3648Mi` memory for kustomize workloads. Helm MongoDB adds `100m` CPU and `384Mi` memory, so the intended steady-state request is about `1200m` CPU and `4032Mi` memory before Kubernetes system pods. That is deliberately tight for one `e2-standard-2`; if pods are pending, inspect requests before increasing replicas.

Verify HPA state:

```powershell
kubectl get hpa -n veyviz-prod
kubectl describe hpa web-hpa -n veyviz-prod
```

If `terraform apply` fails with `E2_CPUS` quota `0`, do not hand-edit the cluster. Leave Helm on `values-cost-cell.yaml`, request/enable at least `2` E2 CPUs in `asia-south1`, then rerun the same Terraform apply.

Verify there are no unused running machines:

```powershell
gcloud compute instances list `
  --project=surveillance-demo-490508 `
  --format="table(name,zone.basename(),machineType.basename(),status)"
```

Expected idle result for this profile:

```text
veyviz-hub-vm                                      us-central1-a  e2-standard-2  TERMINATED
gke-veyviz-gke-prod-asia-south1-app-...           asia-south1-a  e2-standard-2  RUNNING
```

One terminated VM can still have attached disk cost. That is not a running unused machine, but delete or snapshot-and-delete its disk later if the VM is no longer needed for support/rollback.

## UAT Data Isolation

Use `deploy/config/uat/golden-data-isolation.yaml` for synthetic data.

Rules:

- UAT tenants are `veyviz-uat-a` and `veyviz-uat-b`.
- Display names start with `[UAT-COST-CELL]`.
- Object IDs start with `uat_a_`, `uat_b_`, or `uat-cost-cell-`.
- Metadata includes `source=synthetic-uat` and `managedBy=veyviz-uat-golden-data`.
- UAT seed data must not be inserted into `veyviz-prod` or `veyviz-prod-b`.

Leakage checks must fail if Tenant A sees Tenant B data, Tenant B sees Tenant A data, or production tenants show UAT objects.

## Delete UAT Data Later

Delete by selectors, not by manual guessing:

- Tenant IDs: `veyviz-uat-a`, `veyviz-uat-b`.
- ID prefixes: `uat_a_`, `uat_b_`, `uat-cost-cell-`.
- Display name prefix: `[UAT-COST-CELL]`.
- Metadata: `source=synthetic-uat`, `managedBy=veyviz-uat-golden-data`.

For Keycloak, remove the UAT realms/users for `veyviz-uat-a` and `veyviz-uat-b`. For product data, delete only rows/documents/objects matching the tenant IDs and UAT metadata/prefixes. Never run a broad delete against production tenant IDs.

For manual creation and later cleanup of the full R1-R7 UAT fixture set, use `docs/uat-golden-data-manual-runbook.md`.

## When To Leave This Profile

Move back to larger or separate pools when any of these stay true after UAT starts:

- Node CPU is above 70% for more than 15 minutes.
- Node memory is above 80% for more than 15 minutes.
- Live streaming shows startup latency or stream drops under real camera load.
- ClamAV/report rendering causes memory pressure.
- Pods are pending because requests no longer fit.
