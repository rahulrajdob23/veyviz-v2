# Veyviz Hub: Docker → Kubernetes Migration — Implementation Plan v23

> **v23 — Twentieth Senior Architecture Review**
> 5 gaps closed: live-transcoder as first-class workload; internal service auth/PKI mesh;
> analytics Redis streams; alerts full delivery surface; reports LLM env vars corrected.

---

## Confirmed Decisions (unchanged from v13 except where noted)

| Decision                  | Value                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| GKE edge static IP        | Startup script in node pool metadata reattaches reserved IP on every boot                                                                         |
| Bare-metal TURN IP        | Init container reads `spec.nodeName` → `kubectl get node` (ClusterRole + ClusterRoleBinding)                                                      |
| TURN Deployment update    | `strategy: Recreate` — prevents hostNetwork port collision                                                                                        |
| TURN TLS trust            | `turns:turn-N.veyviz.com:5349` — FQDN + Let's Encrypt via cert-manager `Certificate`                                                              |
| TURN Secret reload        | Stakater Reloader watches cert Secret → triggers `Recreate` rollout                                                                               |
| **topology-service PKI**  | `DEVICE_CA_CERT_PEM` + `DEVICE_CA_KEY_PEM` sourced directly from `mqtt-pki` K8s Secret via `secretKeyRef` — **not** ESO/Secret Manager            |
| **Phase 1 staging PKI**   | Self-signed staging PKI generated at cluster bootstrap; swapped for production PKI at cutover                                                     |
| **Keycloak Job identity** | Dedicated `keycloak-provisioner` GSA + Workload Identity binding + `roles/secretmanager.secretVersionAdder` + `roles/secretmanager.secretCreator` |
| **ESO sync**              | `refreshInterval: 5m` + `force-sync=$(date +%s)` annotation patch on the `ExternalSecret` resource (triggers immediate reconcile)                 |

---

## v14 Issues and Resolutions

### P1-1: topology-service Is an MQTT PKI Consumer — Mount via Env Var, Not File Path

**Finding (confirmed — `device-ca.service.ts:272–290`):**

```typescript
private readAuthorityFromFiles(): AuthorityMaterial | null {
  const certPath = process.env.DEVICE_CA_CERT_PATH?.trim() || '';
  const keyPath  = process.env.DEVICE_CA_KEY_PATH?.trim()  || '';
  if (!certPath && !keyPath) return null;   // ← falls through to env var or local-generate
  ...
}

private readAuthorityFromEnv(): AuthorityMaterial | null {
  const certPem = process.env.DEVICE_CA_CERT_PEM;   // ← env var path
  const keyPem  = process.env.DEVICE_CA_KEY_PEM;
  ...
}
```

topology-service has **two** paths to load the Device CA: file paths (`DEVICE_CA_CERT_PATH`/`DEVICE_CA_KEY_PATH`) or inline PEM env vars (`DEVICE_CA_CERT_PEM`/`DEVICE_CA_KEY_PEM`). If both are unset it generates a local CA per tenant (logged as a warning). In Kubernetes, the **env var path is the correct approach** — the DEVICE_CA key and cert are loaded directly from the shared `mqtt-pki` K8s Secret via `secretKeyRef`, exactly the same Secret that is swapped to production PKI at cutover.

**Corrected topology-service K8s deployment:**

```yaml
# No volume mount needed for Device CA
env:
  - name: DEVICE_CA_CERT_PEM
    valueFrom:
      secretKeyRef:
        name: mqtt-pki # same Secret as all other MQTT consumers
        key: device-ca.crt
  - name: DEVICE_CA_KEY_PEM
    valueFrom:
      secretKeyRef:
        name: mqtt-pki
        key: device-ca.key
```

**MQTT mTLS clients** (connect to VerneMQ broker, hard-fail if certs missing):

| Service               | Files from `mqtt-pki` Secret                                    | Env vars                                                                         |
| --------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **VerneMQ**           | `device-ca.crt`, `mqtt-server.crt`, `mqtt-server.key`           | Volume mount at `/etc/mqtt/certs/`                                               |
| **mqtt-bridge**       | `device-ca.crt`, `veyviz-bridge.crt`, `veyviz-bridge.key`       | `MQTT_TLS_CA_CERT_FILE`, `MQTT_TLS_CLIENT_CERT_FILE`, `MQTT_TLS_CLIENT_KEY_FILE` |
| **signaling-service** | `device-ca.crt`, `veyviz-signaling.crt`, `veyviz-signaling.key` | same pattern                                                                     |
| **cloud-processor**   | `device-ca.crt`, `veyviz-processor.crt`, `veyviz-processor.key` | same pattern                                                                     |

**Device CA consumer** (issues device certs — does NOT connect to MQTT broker):

| Service              | Files from `mqtt-pki` Secret     | Env vars                                                                                |
| -------------------- | -------------------------------- | --------------------------------------------------------------------------------------- |
| **topology-service** | `device-ca.crt`, `device-ca.key` | `DEVICE_CA_CERT_PEM`, `DEVICE_CA_KEY_PEM` via `secretKeyRef` — no `MQTT_TLS_*` env vars |

---

### P1-2: Phase 1 Staging PKI — Bootstrap First, Swap at Cutover

**Finding (confirmed):** The Phase 1 service checklist said `mqtt-pki Secret created from exported PKI files`, but the export only happens at Week 7 cutover. mqtt-bridge, signaling-service, and cloud-processor all `throw CRITICAL FATAL` at startup if `MQTT_MTLS_REQUIRED=true` and client cert/key files are missing (`mqtt-bridge/src/index.ts:107–110`, `signaling/src/index.ts:154–158`). The cluster cannot reach Phase 1 exit validation without a PKI in place from Day 1.

**Corrected Design — Two-Stage PKI:**

**Stage 1 (Week 1 — Bootstrap Staging PKI):**

Generate a self-signed staging PKI specifically for pre-cutover cluster validation. This has the same structure as the production `mqtt_pki` volume but is not the production CA:

```bash
# Run once, locally, during infrastructure setup:
# Generate into a real host directory — NOT a Docker named volume
mkdir -p /tmp/staging-pki

docker run --rm \
  -v /tmp/staging-pki:/pki \
  alpine:3.20 sh -exc '
    apk add --no-cache openssl

    # Staging device CA
    openssl genrsa -out /pki/device-ca.key 4096
    openssl req -x509 -new -key /pki/device-ca.key -days 365 \
      -subj "/CN=Veyviz Staging Device CA/O=Veyviz" -out /pki/device-ca.crt

    # Staging mqtt-server cert (SAN: mqtt, localhost)
    openssl genrsa -out /pki/mqtt-server.key 2048
    openssl req -new -key /pki/mqtt-server.key -subj "/CN=mqtt/O=Veyviz" \
      -out /pki/mqtt-server.csr
    printf "[v3]\nsubjectAltName=DNS:mqtt,DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth" \
      > /pki/mqtt-server.ext
    openssl x509 -req -in /pki/mqtt-server.csr -CA /pki/device-ca.crt \
      -CAkey /pki/device-ca.key -CAcreateserial -days 365 \
      -extfile /pki/mqtt-server.ext -out /pki/mqtt-server.crt
    rm -f /pki/mqtt-server.csr /pki/mqtt-server.ext

    # Staging client certs for each internal service
    for name in veyviz-bridge veyviz-signaling veyviz-processor; do
      openssl genrsa -out /pki/${name}.key 2048
      openssl req -new -key /pki/${name}.key -subj "/CN=${name}/O=Veyviz" \
        -out /pki/${name}.csr
      printf "[v3]\nextendedKeyUsage=clientAuth" > /pki/${name}.ext
      openssl x509 -req -in /pki/${name}.csr -CA /pki/device-ca.crt \
        -CAkey /pki/device-ca.key -CAcreateserial -days 365 \
        -extfile /pki/${name}.ext -out /pki/${name}.crt
      rm -f /pki/${name}.csr /pki/${name}.ext
    done

    ls /pki   # verify 10 files
'

# /tmp/staging-pki is now a real host directory with all 10 files
ls /tmp/staging-pki     # confirm: device-ca.key/crt, mqtt-server.key/crt, three .key/.crt pairs

# Load into GKE as the mqtt-pki Secret
kubectl create secret generic mqtt-pki \
  --from-file=/tmp/staging-pki/ \
  -n veyviz \
  --dry-run=client -o yaml | kubectl apply -f -

# Verify all 10 keys are present in the Secret before deploying services:
kubectl get secret mqtt-pki -n veyviz \
  -o jsonpath='{.data}' | python3 -c \
  "import sys,json; d=json.load(sys.stdin); assert len(d)==10, f'Expected 10 keys, got {len(d)}: {list(d.keys())}'; print('OK: all 10 keys present')"
```

**Phase 1 services** run with `MQTT_MTLS_REQUIRED=true` against the staging PKI. All validation tests pass.

The staging PKI is:

- **Not** trusted by production edge connectors (different CA — connectors don't connect in pre-cutover)
- **Not** used to issue device certificates for production enrollments
- Valid only for the internal service-to-service mTLS path within the cluster

**Stage 2 (Week 7 Cutover — Swap to Production PKI):**

```bash
# At Step 4 of the cutover runbook, AFTER export from VM:
# Overwrite mqtt-pki Secret with production PKI files
kubectl create secret generic mqtt-pki \
  --from-file=device-ca.key=/backup/mqtt-pki-.../device-ca.key \
  --from-file=device-ca.crt=/backup/mqtt-pki-.../device-ca.crt \
  --from-file=mqtt-server.key=/backup/mqtt-pki-.../mqtt-server.key \
  --from-file=mqtt-server.crt=/backup/mqtt-pki-.../mqtt-server.crt \
  --from-file=veyviz-bridge.key=/backup/mqtt-pki-.../veyviz-bridge.key \
  --from-file=veyviz-bridge.crt=/backup/mqtt-pki-.../veyviz-bridge.crt \
  --from-file=veyviz-signaling.key=/backup/mqtt-pki-.../veyviz-signaling.key \
  --from-file=veyviz-signaling.crt=/backup/mqtt-pki-.../veyviz-signaling.crt \
  --from-file=veyviz-processor.key=/backup/mqtt-pki-.../veyviz-processor.key \
  --from-file=veyviz-processor.crt=/backup/mqtt-pki-.../veyviz-processor.crt \
  -n veyviz --dry-run=client -o yaml | kubectl apply -f -
```

> **Authoritative restart order:** Do NOT restart `mqtt-broker` here. The broker restart and MQTT client
> restarts are handled in cutover Steps 4f and 4g (scale to 0 → restore state → scale to 1 → restart clients).
> This code block shows only the Secret update.

**Staging PKI is deleted after successful cutover:**

```bash
# Confirm production PKI is active and connectors reconnected:
kubectl exec -n veyviz mqtt-broker-0 -- /vernemq/bin/vmq-admin session show
# Then delete staging PKI job artifacts
kubectl delete configmap staging-pki-manifest -n veyviz --ignore-not-found
```

---

### P1-3: Keycloak Jobs Needs Workload Identity IAM to Write to Secret Manager

**Finding (confirmed — no workload identity in v13):** GCP Secret Manager's `createSecret` and `addSecretVersion` API calls require IAM. A Kubernetes Job pod cannot call Secret Manager without credentials. The correct GKE credential model is Workload Identity: bind a Kubernetes ServiceAccount (KSA) to a GCP Service Account (GSA) with the required IAM role.

**Corrected Design — Dedicated GSA + Workload Identity:**

```hcl
# terraform/modules/keycloak-provisioner/main.tf

# GCP Service Account for Keycloak provisioning
resource "google_service_account" "keycloak_provisioner" {
  account_id   = "keycloak-provisioner"
  display_name = "Keycloak Realm Provisioner — writes client secrets to Secret Manager"
  project      = var.gcp_project
}

# IAM: allow creating and versioning secrets only
resource "google_project_iam_member" "keycloak_provisioner_secret_writer" {
  project = var.gcp_project
  role    = "roles/secretmanager.secretVersionAdder"
  member  = "serviceAccount:${google_service_account.keycloak_provisioner.email}"
}

# Also allow creating NEW Secret resources (needed for first tenant)
resource "google_project_iam_member" "keycloak_provisioner_secret_creator" {
  project = var.gcp_project
  role    = "roles/secretmanager.secretCreator"    # separate from writer — least privilege
  member  = "serviceAccount:${google_service_account.keycloak_provisioner.email}"
}

# Workload Identity binding: KSA keycloak-provisioner in veyviz-ops namespace
resource "google_service_account_iam_member" "keycloak_provisioner_wi" {
  service_account_id = google_service_account.keycloak_provisioner.name
  role               = "roles/iam.workloadIdentityUser"
  member = "serviceAccount:${var.gcp_project}.svc.id.goog[veyviz-ops/keycloak-provisioner]"
}
```

```yaml
# Kubernetes ServiceAccount with Workload Identity annotation
apiVersion: v1
kind: ServiceAccount
metadata:
  name: keycloak-provisioner
  namespace: veyviz-ops
  annotations:
    iam.gke.io/gcp-service-account: keycloak-provisioner@<GCP_PROJECT>.iam.gserviceaccount.com
```

The `keycloak-realm-init` Job uses this ServiceAccount:

```yaml
spec:
  template:
    spec:
      serviceAccountName: keycloak-provisioner
      automountServiceAccountToken: true
```

The GSA has only `secretVersionAdder` + `secretCreator` — it cannot read, delete, or list secrets. Narrowest possible IAM scope for this operation.

---

### P2-1: ESO Sync — 5-Minute Refresh + Job Completion Trigger

**Finding (confirmed):** `refreshInterval: 1h` means tenant web pods can wait up to 60 minutes for secrets after the provisioning Job completes. The plan's own text acknowledged "a manual force-sync annotation may be needed" — making installs nondeterministic.

**Corrected Design — 5-Minute Refresh + Immediate Trigger from Job:**

**Step 1 — Reduce `refreshInterval` to 5 minutes:**

```yaml
spec:
  refreshInterval: 5m # from 1h — acceptable polling frequency for Secret Manager
```

**Step 2 — Job completion triggers immediate ESO sync:**

The `keycloak-realm-init` Job's final step annotates the `ExternalSecret` to force an immediate reconcile:

```typescript
// Last step in keycloak-realm-provisioner/src/main.ts:

// After writing all secrets to Secret Manager, trigger immediate ESO reconcile
const k8sApi = kc.makeApiClient(CustomObjectsApi);
await k8sApi.patchNamespacedCustomObject(
  'external-secrets.io',
  'v1beta1',
  `veyviz-${TENANT_ID}`,
  'externalsecrets',
  'keycloak-tenant-secrets',
  [{ op: 'add', path: '/metadata/annotations/force-sync', value: Date.now().toString() }],
  undefined,
  undefined,
  undefined,
  { headers: { 'Content-Type': 'application/json-patch+json' } },
);
```

ESO responds to annotation changes by triggering an immediate reconcile. The K8s Secret is populated within seconds of the Job writing to Secret Manager.

**Job RBAC — Role in tenant namespace + RoleBinding to cross-namespace SA:**

The Job runs as `veyviz-ops/keycloak-provisioner` but patches an `ExternalSecret` in `veyviz-${TENANT_ID}`. A namespaced Role is inert without a RoleBinding. Both must be created in the **tenant namespace**, referencing the SA from `veyviz-ops`:

```yaml
# Role in the tenant namespace
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: keycloak-provisioner-eso
  namespace: veyviz-{{ .Values.tenantId }}
rules:
  - apiGroups: ['external-secrets.io']
    resources: ['externalsecrets']
    verbs: ['get', 'patch']
    resourceNames: ['keycloak-tenant-secrets']
---
# RoleBinding in the tenant namespace — subject is the SA from veyviz-ops
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: keycloak-provisioner-eso
  namespace: veyviz-{{ .Values.tenantId }}
subjects:
  - kind: ServiceAccount
    name: keycloak-provisioner
    namespace: veyviz-ops # cross-namespace: SA is in veyviz-ops
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: keycloak-provisioner-eso
```

Both the Role and RoleBinding are **regular chart resources** (not hooks) — applied by `helm install`/`upgrade` before any hook runs. The `keycloak-realm-init` Job is a `post-install,post-upgrade` hook and only starts after chart resources (including these RBAC objects) are fully applied. See the authoritative Phase 2 checklist for the complete hook-weight model.

**Resulting tenant install flow (deterministic):**

```
keycloak-realm-init Job starts
  → creates Keycloak realm + clients
  → writes 3 client secrets to GCP Secret Manager (via Workload Identity GSA)
  → patches ExternalSecret annotation (immediate ESO reconcile)
  → ESO syncs → K8s Secret "keycloak-tenant-secrets" created/updated (< 30s)
  → Deployment startupProbe waits for Secret key presence
  → tenant web pods start
```

Total tenant provisioning time: < 2 minutes end-to-end.

---

## Phase Plan (Authoritative v23)

### Pre-Phase 1: Product Changes (Weeks 1–3)

- [ ] Both credential routes — `buildTurnIceServers()` + `TURN_TLS_HOSTS` (Phase 2 ready)
- [ ] `rotateCertificate()` — add `brokerCaCertificatePem`
- [ ] Connector firmware update + OTA push

### Phase 1: Single-Tenant GKE (Weeks 1–7)

#### Infrastructure (Week 1)

- [ ] Terraform: VPC, GKE cluster, 3× 1-node `edge-realtime-N` pools with startup scripts
- [ ] Terraform: `keycloak-provisioner` GSA + `roles/secretmanager.secretVersionAdder` + `secretCreator` + Workload Identity binding
- [ ] cert-manager (built-in approver enabled), approver-policy (passive), Istio, NGINX Ingress, ESO
- [ ] Stakater Reloader in `reloader` namespace
- [ ] DNS: `turn-0/1/2.veyviz.com` A records (Phase 2 readiness)

#### Bootstrap Staging PKI (Week 1, before any service deployment)

- [ ] Generate staging PKI (device CA + mqtt-server + 3 client certs) locally
- [ ] Load into `mqtt-pki` K8s Secret in `veyviz` namespace
- [ ] Verify Secret has all 10 file keys before proceeding

#### Shared Security Assets (Week 2, before any service deployment)

- [ ] `internal-service-token` K8s Secret — `INTERNAL_SERVICE_TOKEN` shared across **all 12 services**; generate a 256-bit random hex value; store in GCP Secret Manager and ESO-sync
- [ ] `internal-http-pki` K8s Secret — generate internal CA + one cert/key pair per service (`api-gateway-core`, `topology-service`, `alerts-service`, `analytics-service`, `forensics-service`, `recordings-service`, `reports-service`, `watchlist-service`, `signaling`, `mqtt-bridge`, `cloud-processor`, `live-transcoder`) + `internal-http-ca.crt` + `node-extra-ca-bundle.crt`; mount as `/run/internal-http-pki` (readOnly) on all services
- [ ] `INTERNAL_SERVICE_TLS_ENABLED=false` in `.env.vm` — carry this flag into Helm values for Phase 1 (mTLS off; token-only auth); enable mTLS in Phase 2

#### Services (Weeks 2–6)

- [ ] MongoDB StatefulSet, Redis Sentinel, PostgreSQL-HA
- [ ] VerneMQ StatefulSet — `mqtt-pki` Secret volume at `/etc/mqtt/certs/`; full directory ACL mount
- [ ] **topology-service** — `DEVICE_CA_CERT_PEM` + `DEVICE_CA_KEY_PEM` from `mqtt-pki` Secret; `internal-service-token` + `internal-http-pki` mounts
- [ ] **api-gateway** — `internal-service-token` mount; `api-gateway-media-secrets` ESO ExternalSecret (`RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM`, `MEDIA_MTX_VIEWER_PASSWORD`, `WS_TICKET_SECRET`); Stakater Reloader annotation; `INTERNAL_SERVICE_TLS_ENABLED=false`; `NODE_EXTRA_CA_CERTS=/run/internal-http-pki/node-extra-ca-bundle.crt`
- [ ] **alerts-service** — `internal-service-token` + `internal-http-pki` mounts; `WATCHLIST_REDIS_URL` (Redis DB 1); `ALERTS_EVENT_CHANNEL=alerts:realtime`; `GCS_ALERTS_BUCKET` if snapshot upload enabled; `ALERTS_EMAIL_ENABLED` + `SMTP_*` K8s Secret (separate from reports if different relay); `ALERTS_TWILIO_ENABLED` + `TWILIO_*` if WhatsApp enabled; `ALERT_SNAPSHOT_ALLOWED_HOSTS=app.veyviz.com,media-gateway.veyviz.com`
- [ ] **analytics-service** — `internal-service-token` + `internal-http-pki` mounts; `REDIS_URL` (Redis DB 0); `PERIMETER_STREAM_KEY=analytics:perimeter`; `FOOTFALL_STREAM_KEY=analytics:footfall`; `ANALYTICS_STREAM_KEY` (optional); WebSocket port exposed for realtime fanout
- [ ] **forensics-service** — `internal-service-token` + `internal-http-pki` mounts; `FORENSICS_DB_*` / Cloud SQL PostgreSQL connection; `FORENSICS_ALLOWED_SOURCE_HOSTS`; `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`; `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`; egress NetworkPolicy for processor host; no Redis durable search/task authority
- [ ] **recordings-service** — `internal-service-token` + `internal-http-pki` mounts; GCS bucket env vars
- [ ] **reports-service** — `replicas: 1`; PDB `maxUnavailable: 0`; `internal-service-token` + `internal-http-pki` mounts; `SMTP_*` K8s Secret; if LLM: `REPORT_SUMMARY_LLM_ENABLED=true` + `REPORT_SUMMARY_LLM_API_KEY` + `REPORT_SUMMARY_LLM_MODEL`; **no HPA**
- [ ] **watchlist-service** — `internal-service-token` + `internal-http-pki` mounts; MongoDB/GCS as durable authority; `WATCHLIST_REDIS_URL` only for cache/change transport; `WATCHLIST_UPLOAD_STREAM=watchlist:upload:stream`; `CLAMAV_HOST`
- [ ] **signaling-service** — `mqtt-pki` Secret volume; `MQTT_MTLS_REQUIRED=true`; `internal-service-token` + `internal-http-pki` mounts
- [ ] **mqtt-bridge** — `mqtt-pki` Secret volume; `MQTT_MTLS_REQUIRED=true`; `internal-service-token` + `internal-http-pki` mounts
- [ ] **cloud-processor** — `mqtt-pki` Secret volume; `MQTT_MTLS_REQUIRED=true`; `internal-service-token` + `internal-http-pki` mounts
- [ ] **live-transcoder** — Python 3 + ffmpeg + ffprobe container image; `internal-service-token` mount (`INTERNAL_SERVICE_TOKEN` required — throws at startup); generated runtime `ConfigMap` mount at `/run/runtime-config` (readOnly, owned by runtime-config-controller); `internal-http-pki` CA cert at `/run/internal-http-pki`; `LIVE_TRANSCODER_API_BASE=https://api-gateway-core:3443`; `MEDIA_MTX_RTSP_BASE=rtsp://mediamtx:8554`; `LIVE_TRANSCODER_PUBLISH_RTSP_BASE=rtsp://mediamtx:8554`
- [ ] **MediaMTX** — `tailscale-mediamtx-proxy` sidecar; `RTSP_PUBLISH_PUBLIC_BASE=rtsp://veyviz-mediamtx-main:8554` (private Tailscale FQDN despite legacy env var name; single-tenant Phase 1)
- [ ] **runtime-config-controller** — request/status/generated `ConfigMap` objects; owns generated ACL and camera manifests; patches only documented workload annotations
- [ ] 3× TURN Deployments — `Recreate`, GCE metadata IP init, no TLS
- [ ] `turn-node-reader` ClusterRole + ClusterRoleBinding

#### Phase 1 Exit Criteria (against staging PKI — all tests valid)

| Test                        | Method                                      | Pass Condition                                                         |
| --------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| Smoke                       | `pnpm run loadtest:auth:smoke`              | 0% error, p95 < 200ms                                                  |
| Sustained load              | `pnpm run loadtest:auth:soak`               | p95 < 500ms / 30 min                                                   |
| Concurrency                 | `pnpm run loadtest:auth:concurrency`        | 500 VUs, p95 < 500ms                                                   |
| Write storm                 | `pnpm run loadtest:auth:writes`             | p95 < 800ms, 0% 5xx                                                    |
| WebSocket                   | `pnpm run loadtest:auth:ws`                 | ≥ 99.9% WS handshake                                                   |
| Live signaling              | `pnpm run loadtest:auth:live`               | ICE exchange succeeds                                                  |
| Analytics                   | `pnpm run loadtest:auth:analytics`          | p95 < 1s                                                               |
| MQTT mTLS                   | Deploy test connector with staging PKI cert | Connects to VerneMQ via staging CA; `MQTT_MTLS_REQUIRED=true` enforced |
| MQTT ACL reload             | Add device via UI                           | All broker pods: correct ACL within 90s (hash-verified)                |
| MQTT connector reconnect    | Restart tailscale-mqtt-proxy                | Reconnects < 15s                                                       |
| TURN multi-node ICE         | Browser WebRTC                              | 3 `turn:` entries; relay succeeds via each node                        |
| GKE node replacement        | Trigger pool upgrade                        | TURN pod gets correct IP from GCE metadata                             |
| topology-service device CA  | Issue cert via API                          | `/api/devices/:id/rotate-cert` succeeds; cert signed by staging CA     |
| Node loss                   | Terminate app-core node                     | Reschedule < 90s, no 5xx                                               |
| PostgreSQL/MongoDB failover | Kill primary                                | Failover < 30s                                                         |

#### Cutover Sequence (Week 7)

1. **T-7d:** DNS TTL → 60s; business sign-off
2. **T-0 (02:00):** Maintenance mode on VM
3. **02:05:** Export from VM:
   - `mongodump` → GCS
   - `pg_dump keycloak` → GCS
   - `redis BGSAVE` + copy RDB → GCS
   - Full `mqtt_pki` Docker volume (all 10 files) → GCS
   - `mqtt_data` VerneMQ volume (session state) → GCS
   - `loki_data` volume → GCS (tar.gz)
4. **02:30:** Import to GKE (ordered — broker state before broker starts):

   **4a. Scale VerneMQ StatefulSet to 0 first** (PVC is retained, pod is gone):

   ```bash
   kubectl scale statefulset mqtt-broker --replicas=0 -n veyviz
   kubectl wait --for=delete pod/mqtt-broker-0 -n veyviz --timeout=60s
   ```

   **4b. Restore VerneMQ session state into the idle PVC** (via temp restore pod):

   ```bash
   # Spin up a temp pod that mounts the same PVC
   kubectl run vernemq-restore --rm -i --restart=Never \
     --image=alpine:3.20 \
     --overrides='{"spec":{"volumes":[{"name":"data","persistentVolumeClaim":{"claimName":"data-mqtt-broker-0"}}],"containers":[{"name":"vernemq-restore","image":"alpine:3.20","command":["sh"],"stdin":true,"tty":true,"volumeMounts":[{"name":"data","mountPath":"/var/lib/vernemq"}]}]}}' \
     -- sh -c 'rm -rf /var/lib/vernemq/* && tar xzf - -C /var/lib/vernemq' \
     < /backup/vernemq-data-<TIMESTAMP>.tar.gz
   ```

   **4c. Restore Loki observability history** (via temp pod mounting Loki PVC):

   ```bash
   kubectl run loki-restore --rm -i --restart=Never \
     --image=alpine:3.20 \
     --overrides='{"spec":{"volumes":[{"name":"data","persistentVolumeClaim":{"claimName":"loki-storage"}}],"containers":[{"name":"loki-restore","image":"alpine:3.20","command":["sh"],"stdin":true,"tty":true,"volumeMounts":[{"name":"data","mountPath":"/loki"}]}]}}' \
     -- sh -c 'tar xzf - -C /' \
     < /backup/loki-data-<TIMESTAMP>.tar.gz
   # Verify chunk count after restore:
   kubectl run loki-restore --rm -i --restart=Never --image=alpine:3.20 \
     --overrides='...' -- sh -c 'find /loki/chunks -type f | wc -l'
   ```

   **4d. MongoDB, Keycloak PG, Redis:**

   ```bash
   kubectl exec -n veyviz mongodb-0 -- mongorestore --drop .../mongo-<TIMESTAMP>
   kubectl exec -n veyviz postgres-0 -- psql -U keycloak keycloak < .../keycloak-<TIMESTAMP>.sql
   kubectl cp /backup/redis-<TIMESTAMP>.rdb veyviz/redis-0:/data/dump.rdb
   kubectl delete pod redis-0 -n veyviz
   ```

   **4e. Production PKI swap** — overwrite `mqtt-pki` Secret:

   ```bash
   kubectl create secret generic mqtt-pki \
     --from-file=device-ca.key=.../device-ca.key \
     --from-file=device-ca.crt=.../device-ca.crt \
     --from-file=mqtt-server.key=.../mqtt-server.key \
     --from-file=mqtt-server.crt=.../mqtt-server.crt \
     --from-file=veyviz-bridge.key=.../veyviz-bridge.key \
     --from-file=veyviz-bridge.crt=.../veyviz-bridge.crt \
     --from-file=veyviz-signaling.key=.../veyviz-signaling.key \
     --from-file=veyviz-signaling.crt=.../veyviz-signaling.crt \
     --from-file=veyviz-processor.key=.../veyviz-processor.key \
     --from-file=veyviz-processor.crt=.../veyviz-processor.crt \
     -n veyviz --dry-run=client -o yaml | kubectl apply -f -
   ```

   **4f. Bring VerneMQ back up and restart all MQTT clients** (broker starts with restored state):

   ```bash
   # Broker comes up first — restored state already on PVC
   kubectl scale statefulset mqtt-broker --replicas=1 -n veyviz
   kubectl wait --for=condition=Ready pod/mqtt-broker-0 -n veyviz --timeout=120s

   # Then restart MQTT clients with production PKI
   kubectl rollout restart \
     deployment/mqtt-bridge \
     deployment/signaling-service \
     deployment/cloud-processor \
     deployment/topology-service \
     -n veyviz
   kubectl rollout status deployment/mqtt-bridge -n veyviz --timeout=120s
   kubectl rollout status deployment/topology-service -n veyviz --timeout=120s
   ```

5. **03:00:** Verify:
   - All pods `Running`; `kubectl get pods -n veyviz` shows 0 `Error`/`CrashLoopBackOff`
   - VerneMQ shows pre-existing sessions: `kubectl exec -n veyviz mqtt-broker-0 -- /vernemq/bin/vmq-admin session show | wc -l` > 0
   - Loki chunk count matches exported count (from step 4c verify)
   - topology-service issues cert using production CA: `/api/devices/:id/rotate-cert` — check `brokerCaCertificatePem` fingerprint matches `device-ca.crt` from production PKI
   - Test connector connects using production CA trust chain
   - Keycloak login end-to-end
   - TURN relay from external browser
6. **03:20:** DNS flip to GKE Ingress IP
7. **03:20–05:20:** Monitor; rollback if error rate > 1%

---

### Phase 2: TURN TLS + Multi-Tenant (Weeks 8–10)

**TURN TLS (cert-manager + Reloader):**

- [ ] cert-manager `Certificate` objects: `turn-0/1/2-tls` (LE, DNS-01, `renewBefore: 360h`)
- [ ] Stakater Reloader annotation on each TURN Deployment
- [ ] `TURN_TLS_HOSTS` in web Helm values; credential routes emit `turns:turn-N.veyviz.com:5349`

**approver-policy (strictly ordered, before built-in approver disabled):**

Full policy + binding inventory — all three must be in place before the built-in approver is disabled:

| Policy                       | Covers                                                        | Namespace     | Requesting SA                            | Bound via          |
| ---------------------------- | ------------------------------------------------------------- | ------------- | ---------------------------------------- | ------------------ |
| `cluster-services-policy`    | VerneMQ, MediaMTX, internal cluster TLS                       | cluster-wide  | `cert-manager-controller` (cert-manager) | ClusterRoleBinding |
| `letsencrypt-ingress-policy` | `*.app.veyviz.com`, `app.veyviz.com` Ingress TLS              | cluster-wide  | `cert-manager-controller` (cert-manager) | ClusterRoleBinding |
| `letsencrypt-turn-policy`    | `turn-0.veyviz.com`, `turn-1.veyviz.com`, `turn-2.veyviz.com` | `veyviz-edge` | `cert-manager-controller` (cert-manager) | ClusterRoleBinding |

The TURN certs are `Certificate` CRDs in `veyviz-edge`. cert-manager's controller SA creates the `CertificateRequest`. Without an explicit `letsencrypt-turn-policy` binding, TURN cert issuance stalls immediately when the built-in approver is disabled.

```yaml
# charts/phase2-policies/templates/letsencrypt-turn-policy.yaml
apiVersion: policy.cert-manager.io/v1alpha1
kind: CertificateRequestPolicy
metadata:
  name: letsencrypt-turn-policy
spec:
  selector:
    issuerRef:
      name: letsencrypt-prod
      kind: ClusterIssuer
  allowed:
    dnsNames:
      values:
        - 'turn-0.veyviz.com'
        - 'turn-1.veyviz.com'
        - 'turn-2.veyviz.com'
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: cert-manager-controller-turn-policy-use
rules:
  - apiGroups: ['policy.cert-manager.io']
    resources: ['certificaterequestpolicies']
    resourceNames: ['letsencrypt-turn-policy']
    verbs: ['use']
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: cert-manager-controller-turn-policy-use
subjects:
  - kind: ServiceAccount
    name: cert-manager-controller
    namespace: cert-manager
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cert-manager-controller-turn-policy-use
```

Checklist:

- [ ] `cluster-services-policy` + `cert-manager-controller` ClusterRoleBinding
- [ ] `letsencrypt-ingress-policy` + `cert-manager-controller` ClusterRoleBinding
- [ ] `letsencrypt-turn-policy` + `cert-manager-controller` ClusterRoleBinding (TURN certs in `veyviz-edge`)
- [ ] Verify all 3 TURN `Certificate` objects reach `Ready=True` in staging before disabling built-in approver
- [ ] Disable built-in approver: `--controllers=*,-certificaterequests-approver`

**Multi-tenant:**

- [ ] Helm chart parameterized on `tenantId`
- [ ] `keycloak-provisioner` KSA + Workload Identity annotation (GSA from Terraform)
- [ ] Per-tenant Helm chart resource deployment order:
  - **Regular chart resources** (applied by `helm install`/`upgrade` before any hooks): `ExternalSecret keycloak-tenant-secrets` (`refreshInterval: 5m`), `keycloak-provisioner-eso` Role + RoleBinding in tenant namespace
  - **`post-install,post-upgrade` hook** (weight `"10"`, runs after all chart resources are applied): `keycloak-realm-init` Job (realm + clients → Secret Manager → patch ExternalSecret)
- [ ] `ExternalSecret` as regular chart resource (not a hook) — tracked by Helm, updated on upgrade, deleted on uninstall
- [ ] Job as `post-install,post-upgrade` hook — ExternalSecret guaranteed to exist when Job runs
- [ ] ESO `ExternalSecret`: `refreshInterval: 5m`; force-sync annotation < 30s after Job writes to Secret Manager
- [ ] Per-tenant env: `KEYCLOAK_REALM`, `KEYCLOAK_ISSUER`, `KEYCLOAK_CLIENT_SECRET_*`
- [ ] Namespace-scoped RBAC, per-tenant VerneMQ + Tailscale

### Storage Workstream (Weeks 1–6, parallel)

- [ ] `@veyviz/storage` — `IStorageService`, `GcsStorageService`, `S3StorageService`
- [ ] All 4 services migrated; both backends validated

### Phase 3: Bare Metal (Weeks 11–14)

- [ ] k3s, MetalLB, Longhorn, SealedSecrets
- [ ] cert-manager + approver-policy — same Phase 2 sequence (cluster-services-policy + letsencrypt-ingress-policy + **letsencrypt-turn-policy**)
- [ ] `turn-node-reader` ClusterRole + ClusterRoleBinding (now active)
- [ ] `serviceAccountName: turn-csr-requester` on TURN Deployments
- [ ] Staging PKI bootstrap → production swap same sequence as GKE
- [ ] **`tailscale-mediamtx-proxy` sidecar in MediaMTX Deployment** — same Tailscale sidecar pattern as GKE
- [ ] **`RTSP_PUBLISH_PUBLIC_BASE=rtsp://veyviz-mediamtx-<tenantId>:8554`** in api-gateway Helm values (Tailscale FQDN, parameterized per tenant)
- [ ] **`api-gateway-media-secrets`** — generate `rtsp-jwt-private-key`, `media-mtx-viewer-password`, `ws-ticket-secret`; store in SealedSecrets (bare-metal has no GCP Secret Manager); ESO ExternalSecret replaced by SealedSecret → K8s Secret directly
- [ ] **api-gateway Deployment: `secret.reloader.stakater.com/reload: api-gateway-media-secrets`** annotation
- [ ] MinIO, `STORAGE_BACKEND=s3`, GCS-to-MinIO migration
- [ ] forensics-service: `FORENSICS_ALLOWED_SOURCE_HOSTS`, `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`, `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`, egress NetworkPolicy carried into bare-metal NetworkPolicy
- [ ] reports-service: `replicas: 1`, in-process cron, `SMTP_*` SealedSecret

---

## ASVS L2 Compliance Map (Final)

| ASVS                  | How Met                                                                                                                                                                                                                                                                                            | Scope             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| V1.14 Least privilege | `turn-node-reader` ClusterRole (bare metal, `nodes get` only). `keycloak-provisioner` GSA: `secretVersionAdder` + `secretCreator` only — no read/delete/list. ESO Role: `externalsecrets get/patch` on named resource only.                                                                        | All               |
| V1.14 exception       | TURN `hostNetwork: true`, `veyviz-edge` `privileged` PSS                                                                                                                                                                                                                                           | `veyviz-edge`     |
| V6 Cryptography       | Phase 1: full mTLS PKI (10 files) in `mqtt-pki` Secret. Staging PKI for pre-cutover validation; production swap at cutover. topology-service: `DEVICE_CA_CERT_PEM`/`DEVICE_CA_KEY_PEM` via secretKeyRef. Phase 2+: LE TURN TLS, Reloader auto-restart.                                             | All               |
| V7 Logging            | Loki + Promtail. Loki state migrated at cutover.                                                                                                                                                                                                                                                   | All               |
| V9 Communication      | NGINX Ingress: HSTS, CSP, X-Content-Type-Options                                                                                                                                                                                                                                                   | Ingress           |
| V10 Malicious code    | ClamAV, freshclam                                                                                                                                                                                                                                                                                  | `veyviz-security` |
| V12 Transport         | Istio STRICT mTLS. Full-directory ACL ConfigMap mount. ACL hash-verified per pod. `MQTT_MTLS_REQUIRED=true` on 4 MQTT broker clients (VerneMQ, mqtt-bridge, signaling, cloud-processor). topology-service: Device CA consumer only (`DEVICE_CA_CERT_PEM`/`DEVICE_CA_KEY_PEM`), not an MQTT client. | All               |
| V13 API               | Keycloak per-tenant realm isolation. Workload Identity for Secret Manager writes. ESO sync deterministic (< 30s).                                                                                                                                                                                  | Multi-tenant      |
| V14 Configuration     | Trivy, cosign, Binary Authorization, namespace PSS                                                                                                                                                                                                                                                 | All               |
| V17 Media transport   | Phase 1: plain TURN, 3 nodes. Phase 2+: `turns:` FQDN + LE cert, Reloader auto-reload on renewal.                                                                                                                                                                                                  | `veyviz-edge`     |

---

## v18 Issues and Resolutions

### P1-A: MediaMTX Private RTSP Ingest — Tailscale on Port 8554

**Finding (confirmed — docker-compose.vm.yml:1437, rtsp-auth.service.ts:114):**

In the VM deployment, MediaMTX binds RTSP on `127.0.0.1:8554` and is only reachable on the private `hub_net` bridge. Connectors (Raspberry Pi nodes) publish RTSP streams via the Hub's Tailscale identity, hitting the same loopback-via-Tailscale path used for the MQTT broker. In Kubernetes, the plan deploys a `tailscale-mqtt-proxy` for MQTT but never defines an equivalent for MediaMTX RTSP ingest.

`rtsp-auth.service.ts:114` defaults `RTSP_PUBLISH_PUBLIC_BASE` to `rtsp://127.0.0.1:8554` — connectors use this URL to publish. Without a private-reachable RTSP endpoint on the K8s cluster, connector ingest and AI-HD publishing both fail.

**Corrected Design — MediaMTX exposed via `tailscale-mediamtx-proxy` sidecar:**

MediaMTX is NOT exposed via Ingress (RTSP is not HTTP). The pattern mirrors the existing `tailscale-mqtt-proxy`:

Although the code contract still uses `RTSP_PUBLISH_PUBLIC_BASE`, Kubernetes
values must point at the private Tailscale/VPN RTSP endpoint. Public RTSP
publish is compatibility or controlled testing only, not the phase-1 target
posture.

```yaml
# mediamtx Deployment: add Tailscale proxy sidecar
containers:
  - name: mediamtx
    image: bluenviron/mediamtx:1.15.5
    ports:
      - containerPort: 8554 # RTSP publish/read
      - containerPort: 9997 # Control API (internal only)

  - name: tailscale-mediamtx-proxy
    image: tailscale/tailscale:latest
    env:
      - name: TS_HOSTNAME
        value: veyviz-mediamtx-{{ .Values.tenantId }} # tenant-scoped — no collision across namespaces
      - name: TS_AUTHKEY
        valueFrom:
          secretKeyRef:
            name: tailscale-auth
            key: TS_AUTHKEY
      - name: TS_SERVE_CONFIG
        value: |
          {"TCP": {"8554": {"TCPForward": "127.0.0.1:8554"}}}
```

With this:

- Connectors publish to `rtsp://veyviz-mediamtx-<tenantId>:8554/<path>?jwt=<ticket>`
- `RTSP_PUBLISH_PUBLIC_BASE` in api-gateway is set to `rtsp://veyviz-mediamtx-{{ .Values.tenantId }}:8554` (Tailscale FQDN, per-tenant)
- `MEDIA_MTX_RTSP_PUBLIC_BASE` for read is set to the same or an HTTPS-based HLS endpoint
- AI workers (cloud-processor) that publish `hd_ai` streams connect via the same Tailscale hostname

**Phase 1 service checklist addition:**

- [ ] `tailscale-mediamtx-proxy` sidecar in MediaMTX Deployment
- [ ] `RTSP_PUBLISH_PUBLIC_BASE=rtsp://veyviz-mediamtx-<tenantId>:8554` in api-gateway Helm values (per-tenant; use `main` for single-tenant Phase 1)
- [ ] `MEDIA_MTX_CONTROL_API_BASE=http://localhost:9997` (intra-pod, no Tailscale needed for control)

---

### P1-B: Replica-Safe api-gateway Media Auth Secrets

**Finding (confirmed — rtsp-auth.service.ts:468–483, :536–540):**

```typescript
// Line 474: ephemeral key generated per pod if env var unset
const generated = generateKeyPairSync('rsa', { modulusLength: 2048 });
// ...
this.logger.warn('RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM not set; generated ephemeral RTSP signing key');

// Line 538: hard throws if MEDIA_MTX_VIEWER_PASSWORD unset
if (!password) {
  throw new Error('MEDIA_MTX_VIEWER_PASSWORD is required');
}
```

With multiple api-gateway replicas:

- Each pod with `RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM` unset generates its own ephemeral RSA keypair
- Pod A issues a publish ticket → Pod B receives the MediaMTX auth callback → verifies with a **different public key** → `JWTVerifyError` → connector publish denied
- `MEDIA_MTX_VIEWER_PASSWORD` throws at pod startup if unset
- `WS_TICKET_SECRET` (confirmed in mqtt-bridge/src/index.ts) must also be shared across replicas

**Corrected Design — `api-gateway-media-secrets` K8s Secret:**

Create a stable RSA keypair once and store in GCP Secret Manager → ESO syncs to K8s Secret:

```bash
# Generate once, store in Secret Manager:
openssl genrsa -out /tmp/rtsp-jwt.key 2048
openssl pkey -in /tmp/rtsp-jwt.key -pubout -out /tmp/rtsp-jwt.pub
gcloud secrets create rtsp-jwt-private-key --data-file=/tmp/rtsp-jwt.key --project=$GCP_PROJECT
gcloud secrets create media-mtx-viewer-password --data-file=<(echo -n "$MEDIA_MTX_VIEWER_PASSWORD") --project=$GCP_PROJECT
gcloud secrets create ws-ticket-secret --data-file=<(echo -n "$WS_TICKET_SECRET") --project=$GCP_PROJECT
rm -f /tmp/rtsp-jwt.key /tmp/rtsp-jwt.pub
```

```yaml
# ESO ExternalSecret for api-gateway media auth
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: api-gateway-media-secrets
  namespace: veyviz
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: gcp-secret-manager
    kind: ClusterSecretStore
  target:
    name: api-gateway-media-secrets
    creationPolicy: Owner
  data:
    - secretKey: RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM
      remoteRef:
        key: rtsp-jwt-private-key
    - secretKey: MEDIA_MTX_VIEWER_PASSWORD
      remoteRef:
        key: media-mtx-viewer-password
    - secretKey: WS_TICKET_SECRET
      remoteRef:
        key: ws-ticket-secret
```

api-gateway Deployment mounts these as env vars via `envFrom`:

```yaml
envFrom:
  - secretRef:
      name: api-gateway-media-secrets
```

All replicas share the same RSA private key → publish ticket signed by Pod A is verified by Pod B → no cross-pod rejection.

**Secret rotation / reload — Reloader + drain procedure required:**

Kubernetes does NOT update environment variables in running pods when a Secret changes. The `secret.reloader.stakater.com/reload` annotation on the api-gateway Deployment ensures Reloader triggers a rollout when `api-gateway-media-secrets` changes. However, a standard `RollingUpdate` strategy **does create a mixed-key window**: old and new pods are simultaneously live in the Service endpoint pool while traffic shifts, so RTSP auth callbacks and WS ticket verification can hit pods with different signing keys during the rollout.

For this specific rotation event, a drain procedure is required to guarantee zero mixed-key window:

```bash
# Rotation runbook (planned maintenance window, ~2 min downtime):

# 0. Capture baseline Secret resourceVersion BEFORE any change
#    (condition=Ready can already be True from a prior reconcile — don't rely on it)
OLD_VER=$(kubectl get secret api-gateway-media-secrets \
  -n veyviz -o jsonpath='{.metadata.resourceVersion}')
echo "Baseline Secret resourceVersion: $OLD_VER"

# 1. Scale to 0 — all pods removed from Service endpoints before key changes
kubectl scale deployment/api-gateway --replicas=0 -n veyviz
kubectl wait --for=delete pod -l app=api-gateway -n veyviz --timeout=60s

# 2. Update secrets in GCP Secret Manager, then force ESO sync
gcloud secrets versions add rtsp-jwt-private-key \
  --data-file=/path/to/new-rtsp-jwt.key --project=$GCP_PROJECT
kubectl annotate externalsecret api-gateway-media-secrets \
  force-sync=$(date +%s) -n veyviz --overwrite

# 3. Poll until the K8s Secret resourceVersion ACTUALLY changes
#    This proves ESO wrote a new version — not just that the ExternalSecret condition is Ready
timeout 90 bash -c '
  while true; do
    NEW=$(kubectl get secret api-gateway-media-secrets \
      -n veyviz -o jsonpath="{.metadata.resourceVersion}")
    if [ "$NEW" != "'"$OLD_VER"'" ]; then
      echo "Secret updated: '"$OLD_VER"' → $NEW"
      break
    fi
    echo "Waiting for Secret update (resourceVersion still $NEW)..."
    sleep 3
  done
'

# 4. Verify new key is active (compare fingerprint to what was uploaded)
kubectl get secret api-gateway-media-secrets -n veyviz \
  -o jsonpath='{.data.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM}' \
  | base64 -d | openssl pkey -noout -text 2>/dev/null | head -5

# 5. Scale back up — all new pods start with the new key simultaneously
kubectl scale deployment/api-gateway --replicas=<N> -n veyviz
kubectl rollout status deployment/api-gateway -n veyviz --timeout=120s
```

> **Note on normal rolling restarts (non-rotation):** When api-gateway is restarted for code deployments or config changes, the Deployment uses `RollingUpdate`. During a code rollout the signing key is _unchanged_, so old and new pods carry identical keys — no cross-pod verification failure. The drain procedure is only needed for the rotation event, where the signing key itself changes.

**Phase-1 rule:** `RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM` is an RSA 2048 long-lived key. Rotate only in planned maintenance windows; treat it like a TLS CA private key.

**Phase 1 service checklist addition:**

- [ ] `rtsp-jwt-private-key`, `media-mtx-viewer-password`, `ws-ticket-secret` in GCP Secret Manager
- [ ] `api-gateway-media-secrets` ESO ExternalSecret in `veyviz` namespace
- [ ] api-gateway Deployment: `envFrom: secretRef: api-gateway-media-secrets`
- [ ] Exit criterion: Issue RTSP publish ticket on Pod 0, verify via Pod 1 `/api/mediamtx/auth` → 200 OK

---

## Feature Parity Signoff Matrix

This section defines the explicit per-feature validation that must pass before Phase 1 exit. Each row identifies the migration-critical runtime requirements for that feature surface, the specific exit test, and the pass condition.

### Core Infrastructure (Covered by Phase 1 Exit Criteria)

| Feature             | Migration-critical requirements                                                  | Exit test                                     | Pass condition                                                         |
| ------------------- | -------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| MQTT mTLS           | `mqtt-pki` Secret (staging → production), `MQTT_MTLS_REQUIRED=true` on 4 clients | Deploy staging connector with staging CA cert | Connects; `vmq-admin acl show` shows correct entry                     |
| TURN relay          | 3× TURN Deployments, GCE metadata IP, `TURN_EXTERNAL_IPS` CSV                    | Browser WebRTC to 3 cameras                   | All 3 `turn:` candidates appear; relay succeeds                        |
| Device CA issuance  | topology-service `DEVICE_CA_CERT_PEM`/`DEVICE_CA_KEY_PEM` from `mqtt-pki` Secret | POST `/api/devices/:id/rotate-cert`           | Response includes `brokerCaCertificatePem` with staging CA fingerprint |
| RTSP publish ingest | `tailscale-mediamtx-proxy`, `RTSP_PUBLISH_PUBLIC_BASE`                           | Staging connector publishes RTSP stream       | Stream visible in MediaMTX `/v3/paths/list` as `ready: true`           |
| RTSP cross-pod auth | `api-gateway-media-secrets`, stable RSA key                                      | Issue ticket on Pod 0; verify via Pod 1       | HTTP 200 from `/api/mediamtx/auth` on Pod 1 with Pod 0’s token         |

### AI-HD Ingest (New Feature Surface)

| Feature                    | Migration-critical requirements                                     | Exit test                                                       | Pass condition                                                                                                   |
| -------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| AI-HD toggle               | Topology policy state via MQTT, connector ack, `hd_ai` publish path | Toggle AI-HD for a connected camera via UI                      | Cloud-processor publishes to `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai`; MediaMTX path `ready: true` |
| AI-HD read                 | `MEDIA_MTX_RTSP_PUBLIC_BASE`, read ticket issuance                  | Request read ticket for `hd_ai` path                            | Valid JWT ticket returned; HLS/WebRTC stream playable                                                            |
| Connector RTSP ticket flow | `RTSP_PUBLISH_PUBLIC_BASE`, publish ticket API                      | Connector requests ticket; publishes; renews before `refreshAt` | No publish denial; reconnect < 30s on ticket expiry                                                              |

### Forensics

**Confirmed env vars from `processor-adapter.service.ts:42–64` (all throw at constructor if missing or invalid):**

| Env var                                 | Required     | Behavior if missing                                                |
| --------------------------------------- | ------------ | ------------------------------------------------------------------ |
| `FORENSICS_ALLOWED_SOURCE_HOSTS`        | **Required** | throws `FORENSICS_ALLOWED_SOURCE_HOSTS is required.`               |
| `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` | **Required** | throws `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS is required.`        |
| `FORENSICS_PROCESSOR_CALLBACK_BASE_URL` | **Required** | throws `FORENSICS_PROCESSOR_CALLBACK_BASE_URL is required.`        |
| `FORENSICS_PROCESSOR_BASE_URL`          | Optional     | defaults to first entry in `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` |
| `FORENSICS_PROCESSOR_BEARER_TOKEN`      | Optional     | no auth header sent                                                |
| `FORENSICS_PROCESSOR_TIMEOUT_MS`        | Optional     | defaults to 15000ms                                                |
| `FORENSICS_PROCESSOR_RETRIES`           | Optional     | defaults to 1                                                      |

> **Note:** The callback URL key is `FORENSICS_PROCESSOR_CALLBACK_BASE_URL` — NOT `FORENSICS_CALLBACK_BASE_URL`. Must be `https://`. Source hostname validation also applies to all `FORENSICS_ALLOWED_SOURCE_HOSTS` entries (no localhost, no IPs, no private hostnames).

| Feature                                     | Migration-critical requirements                                                                                                                                                                                                                            | Exit test                         | Pass condition                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------ |
| Submit task                                 | `FORENSICS_ALLOWED_SOURCE_HOSTS`, `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`, `FORENSICS_PROCESSOR_CALLBACK_BASE_URL` (all required at startup), `FORENSICS_DB_*`                                                                                             | POST `/api/forensics/tasks`       | Task created; persists in PostgreSQL-backed forensics DB; no constructor throw in pod logs |
| Processor callback                          | `FORENSICS_PROCESSOR_BASE_URL` reachable from cluster; egress NetworkPolicy allows processor host                                                                                                                                                          | Mock processor calls callback URL | Result aggregated; task status updated                                                     |
| Result readback                             | `FORENSICS_DB_*` / Cloud SQL PostgreSQL                                                                                                                                                                                                                    | GET `/api/forensics/tasks/:id`    | Result returned with correct data                                                          |
| Exit criterion addition (Phase 1 checklist) | `FORENSICS_ALLOWED_SOURCE_HOSTS`, `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`, `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`, `FORENSICS_PROCESSOR_BASE_URL` (optional), `FORENSICS_DB_*` / Cloud SQL wiring in Helm values; egress NetworkPolicy for processor host | —                                 | —                                                                                          |

### Watchlist

| Feature                                     | Migration-critical requirements                                                                                                                      | Exit test                                    | Pass condition                                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Create person + upload face                 | MongoDB watchlist metadata, ClamAV, object storage (GCS/MinIO), `WATCHLIST_REDIS_URL` cache/change transport, `WATCHLIST_UPLOAD_STREAM` Redis stream | POST person → POST face attachment           | ClamAV scan passes; metadata persists outside Redis; file written to object storage; Redis stream message published only after durable write |
| Signed URL readback                         | Storage `IStorageService.signUrl()`                                                                                                                  | GET `/api/watchlist/persons/:id/attachments` | Signed URL returned; object accessible                                                                                                       |
| Exit criterion addition (Phase 1 checklist) | MongoDB watchlist authority, `WATCHLIST_REDIS_URL` cache/change transport, `WATCHLIST_UPLOAD_STREAM`, ClamAV `CLAMAV_HOST` in Helm values            | —                                            | —                                                                                                                                            |

### Vault-Backed Signed URLs (Decision Required)

| Feature              | Migration-critical requirements                                             | Decision                                              | Action                                                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vault media delivery | `VAULT_BASE_URL`, `VAULT_TOKEN`, outbound HTTPS allowlist to Vault instance | **Retire or carry forward**                           | If any tenant uses Vault-backed playback: carry `VAULT_BASE_URL`/`VAULT_TOKEN` into `api-gateway` Helm values and add Vault host to egress NetworkPolicy. If no tenant uses it: set `VAULT_BASE_URL=` (empty) to disable; document in runbook. |
| Exit criterion       | Vault decision documented before Phase 1 exit                               | Confirm via `.env.vm` whether `VAULT_BASE_URL` is set | Decision recorded in migration runbook; Kubernetes config matches                                                                                                                                                                              |

### Reports

**Confirmed from `reports.service.ts:2,246` — in-process `@Cron(CronExpression.EVERY_DAY_AT_2AM)` fires for all tenants in the DB.**

**Decision — single replica + in-process cron (no Kubernetes CronJob):**

The `runDaily()` method iterates all tenants from MongoDB and generates+sends one report per tenant. Running this on multiple replicas duplicates emails and PDF uploads. The correct Kubernetes model:

- `reports-service` Deployment: **`replicas: 1`**, no HPA
- In-process `@Cron` stays enabled — do NOT add a Kubernetes CronJob
- Add a `PodDisruptionBudget` with `maxUnavailable: 0` to prevent eviction at 02:00
- If the pod is unavailable at 02:00, the report is missed — this matches the current VM behaviour (no retry)

If HA is required later: add a distributed lock (Redis `SETNX` with TTL) in `runDaily()` before the tenant loop; keep single-replica model for now.

| Feature                       | Migration-critical requirements                                                                                                                                                                                                   | Exit test                                             | Pass condition                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| PDF generation + object write | `STORAGE_BACKEND`, GCS bucket / MinIO endpoint                                                                                                                                                                                    | Trigger report generation                             | PDF uploaded to object storage; signed URL returned                                |
| Report email delivery         | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` in K8s Secret                                                                                                                                                                  | Trigger report send                                   | Email received at test address                                                     |
| Scheduled reports             | `replicas: 1` on reports-service; in-process `@Cron(EVERY_DAY_AT_2AM)`                                                                                                                                                            | Check pod logs at 02:00 or call `runDaily()` directly | Report generated; email sent; no duplicate emails                                  |
| LLM summarization             | `REPORT_SUMMARY_LLM_ENABLED=true`, `REPORT_SUMMARY_LLM_API_KEY`, `REPORT_SUMMARY_LLM_MODEL` (all required); `REPORT_SUMMARY_LLM_PROVIDER` (default `openai`); `REPORT_SUMMARY_LLM_BASE_URL` (default `https://api.openai.com/v1`) | Enable in staging; generate report                    | Summary section present in PDF; no `"LLM is enabled but ... missing"` warn in logs |
| Exit criterion additions      | `SMTP_*` in K8s Secret; `REPORT_SUMMARY_LLM_API_KEY`+`REPORT_SUMMARY_LLM_MODEL` if LLM enabled; `replicas: 1` verified on Deployment                                                                                              | —                                                     | —                                                                                  |

### Web / PWA / Realtime Client

| Feature                   | Migration-critical requirements                                                          | Exit test                                | Pass condition                            |
| ------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------- |
| PWA / offline shell       | Service worker, correct `Cache-Control` headers from NGINX Ingress                       | Load app; go offline; reload             | Shell loads from service worker cache     |
| Responsive layout         | Viewport breakpoints                                                                     | Test at 375px, 768px, 1280px             | No layout overflow; navigation accessible |
| WS ticket-backed realtime | `WS_TICKET_SECRET` stable across replicas (covered by `api-gateway-media-secrets`)       | Open dashboard; disconnect WS; reconnect | Ticket reissued; WS reconnects < 5s       |
| Alerts realtime           | WS alerts channel                                                                        | Trigger alert; observe dashboard         | Alert appears < 3s from event time        |
| Exit criterion additions  | PWA audit score ≥ 90 in staging Lighthouse run; WS reconnect test included in load suite | —                                        | —                                         |

---

### Updated Phase 1 Service Checklist (v18–v23 additions)

- [ ] `tailscale-mediamtx-proxy` sidecar in MediaMTX Deployment
- [ ] `RTSP_PUBLISH_PUBLIC_BASE=rtsp://veyviz-mediamtx-<tenantId>:8554` in api-gateway Helm values (per-tenant; use `main` for single-tenant Phase 1)
- [ ] `api-gateway-media-secrets` ESO ExternalSecret: `RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM`, `MEDIA_MTX_VIEWER_PASSWORD`, `WS_TICKET_SECRET`
- [ ] api-gateway Deployment: `secret.reloader.stakater.com/reload: api-gateway-media-secrets` annotation (Stakater Reloader required)
- [ ] forensics-service: `FORENSICS_ALLOWED_SOURCE_HOSTS`, `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`, `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`, `FORENSICS_PROCESSOR_BASE_URL` (optional), `FORENSICS_DB_*` / Cloud SQL PostgreSQL wiring; egress NetworkPolicy for processor host
- [ ] watchlist-service: MongoDB/GCS durable authority, `WATCHLIST_REDIS_URL` cache/change transport, `WATCHLIST_UPLOAD_STREAM`, `CLAMAV_HOST`
- [x] Vault decision recorded: **Retire**. `VAULT_BASE_URL` is empty in production `.env.vm`. Vault egress not required.
- [ ] reports-service: `replicas: 1`; `SMTP_*` K8s Secret; if LLM enabled: `REPORT_SUMMARY_LLM_ENABLED`, `REPORT_SUMMARY_LLM_API_KEY`, `REPORT_SUMMARY_LLM_MODEL`; verify no HPA on this Deployment
- [ ] **live-transcoder**: `INTERNAL_SERVICE_TOKEN` (required), `LIVE_TRANSCODER_API_BASE`, `MEDIA_MTX_RTSP_BASE`, `LIVE_TRANSCODER_PUBLISH_RTSP_BASE`, `LIVE_TRANSCODER_CA_CERT_FILE`; `runtime-config` volume mount; `internal-http-pki` CA cert mount; ffmpeg/ffprobe in container image
- [ ] **internal service auth/PKI mesh**: `internal-service-token` K8s Secret (`INTERNAL_SERVICE_TOKEN`) shared across all 12 services; `internal-http-pki` Secret with per-service cert/key pairs + CA bundle + `node-extra-ca-bundle.crt`; all services mount `/run/internal-http-pki`
- [ ] **analytics-service**: `PERIMETER_STREAM_KEY`, `FOOTFALL_STREAM_KEY`, `ANALYTICS_STREAM_KEY` (optional); Redis URL; WebSocket fanout verified
- [ ] **alerts-service**: `WATCHLIST_REDIS_URL`, `ALERTS_EVENT_CHANNEL`, `GCS_ALERTS_BUCKET`; `ALERTS_EMAIL_ENABLED`+`SMTP_*` (may differ from reports SMTP); `ALERTS_TWILIO_ENABLED`+`TWILIO_*` if WhatsApp enabled; `ALERT_SNAPSHOT_ALLOWED_HOSTS`, `ALERT_SNAPSHOT_FETCH_TIMEOUT_MS`
- [ ] Web PWA: Lighthouse ≥ 90 in staging; WS ticket reconnect test in load suite

---

## v23 Issues and Resolutions

### P1-A: live-transcoder as a First-Class Migrated Workload

**Finding (confirmed — live-transcoder/main.py:92–145, :474–477):**

`live-transcoder` is a Python service that bridges `hd_source` RTSP streams from MediaMTX to `hd_hevc` paths, transcoding H.265/non-browser-safe video to H.264/yuv420p using ffmpeg. v22 collapses it into generic MediaMTX coverage. It is a distinct workload with its own startup requirements, manifest mount, internal API auth, and ffmpeg/ffprobe runtime dependency.

**Confirmed env vars and mounts (from Settings.load()):**

| Env var                             | Default                                            | Required          | Notes                                                                                                                         |
| ----------------------------------- | -------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `INTERNAL_SERVICE_TOKEN`            | —                                                  | **Required**      | Throws `INTERNAL_SERVICE_TOKEN is required` at startup (line 477)                                                             |
| `LIVE_TRANSCODER_CAMERAS_FILE`      | `/run/runtime-config/live-transcoder-cameras.json` | Required (mount)  | Manifest projected from runtime-config-controller generated `ConfigMap`; polling every `LIVE_TRANSCODER_POLL_MS` ms           |
| `LIVE_TRANSCODER_API_BASE`          | `https://api-gateway-core:3443`                    | Required          | Internal HTTPS to api-gateway (`/api/internal/live-transcoder/ready-sources`, `/api/internal/live-transcoder/publish-ticket`) |
| `MEDIA_MTX_RTSP_BASE`               | `rtsp://mediamtx:8554`                             | Required          | Source RTSP base (reads `hd_source` paths)                                                                                    |
| `LIVE_TRANSCODER_PUBLISH_RTSP_BASE` | `rtsp://mediamtx:8554`                             | Required          | Publish RTSP base (publishes `hd_hevc` paths with JWT ticket)                                                                 |
| `LIVE_TRANSCODER_CA_CERT_FILE`      | `/run/internal-http-pki/internal-http-ca.crt`      | Required (mount)  | CA cert for internal HTTPS TLS verification                                                                                   |
| `LIVE_TRANSCODER_FFMPEG_BIN`        | `ffmpeg`                                           | Required in image | ffmpeg binary; must be present in container                                                                                   |
| `LIVE_TRANSCODER_FFPROBE_BIN`       | `ffprobe`                                          | Required in image | ffprobe binary; must be present in container                                                                                  |
| `LIVE_TRANSCODER_PRESET`            | `veryfast`                                         | Optional          | x264 preset                                                                                                                   |
| `LIVE_TRANSCODER_POLL_MS`           | `1000`                                             | Optional          | Manifest polling interval                                                                                                     |

**Kubernetes Deployment requirements:**

```yaml
# live-transcoder Deployment (summary)
containers:
  - name: live-transcoder
    image: <registry>/live-transcoder:latest # Python 3 + ffmpeg + ffprobe
    envFrom:
      - secretRef:
          name: internal-service-token # INTERNAL_SERVICE_TOKEN
    env:
      - name: LIVE_TRANSCODER_API_BASE
        value: 'https://api-gateway-core:3443' # cluster DNS
      - name: MEDIA_MTX_RTSP_BASE
        value: 'rtsp://mediamtx:8554' # cluster DNS
      - name: LIVE_TRANSCODER_PUBLISH_RTSP_BASE
        value: 'rtsp://mediamtx:8554' # cluster DNS
      - name: LIVE_TRANSCODER_CA_CERT_FILE
        value: '/run/internal-http-pki/internal-http-ca.crt'
    volumeMounts:
      - name: runtime-config
        mountPath: /run/runtime-config # generated ConfigMap from runtime-config-controller
        readOnly: true
      - name: internal-http-pki
        mountPath: /run/internal-http-pki
        readOnly: true
```

**Internal API flow (runtime):**

1. Poll manifest at `LIVE_TRANSCODER_CAMERAS_FILE` every `POLL_MS` ms
2. Call `POST /api/internal/live-transcoder/ready-sources` with `x-internal-token` header → returns which `hd_source` paths are ready in MediaMTX
3. For each ready source: call `POST /api/internal/live-transcoder/publish-ticket` → gets signed JWT publish ticket
4. Run ffprobe on source; if not H.264/yuv420p, transcode with libx264; otherwise copy
5. `ffmpeg` publishes to `hd_hevc` path with `?jwt=<token>`

**Phase 1 exit test:** Enable AI-HD for a connected camera -> runtime-config-controller updates the generated manifest `ConfigMap` -> live-transcoder polls manifest -> ffprobe `hd_source` path returns H.265 codec -> ffmpeg transcodes -> `hd_hevc` path appears in MediaMTX `/v3/paths/list` as `ready: true`.

---

### P1-B: Internal Service Auth and Internal HTTP PKI Mesh

**Finding (confirmed — bootstrap-microservice.ts:17–95, live-transcoder/main.py:103,142–144,200):**

Every internal service (api-gateway, topology, alerts, analytics, forensics, recordings, reports, watchlist, signaling, mqtt-bridge, live-transcoder + cloud-processor) requires **two shared security assets** at startup. v22 mentions internal TLS at a high level but never inventories these assets or defines where they come from in Kubernetes.

**Asset 1 — `INTERNAL_SERVICE_TOKEN` (shared bearer token):**

- Every service bootstrap throws if missing: `INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}`
- live-transcoder also requires it: `if not settings.internal_token: raise RuntimeError("INTERNAL_SERVICE_TOKEN is required")`
- Must be the **same value** in all services
- api-gateway validates it on `/api/internal/*` routes via `x-internal-token` header

**Asset 2 — `/run/internal-http-pki` volume (per-service TLS cert/key + CA bundle):**

- `INTERNAL_SERVICE_CERT_DIR` defaults to `/run/internal-http-pki`
- Each microservice bootstrap reads `${certName}.crt` and `${certName}.key` from this directory
- `INTERNAL_SERVICE_TLS_ENABLED` controls mTLS; defaults to `true` unless explicitly disabled
- api-gateway mounts `node-extra-ca-bundle.crt` as `NODE_EXTRA_CA_CERTS` for Node.js outbound TLS verification
- live-transcoder reads `internal-http-ca.crt` for its custom SSL context

**Kubernetes design:**

```yaml
# 1. Shared token secret (used by all 12 services)
apiVersion: v1
kind: Secret
metadata:
  name: internal-service-token
  namespace: veyviz
type: Opaque
data:
  INTERNAL_SERVICE_TOKEN: <base64-encoded-token>
---
# 2. PKI Secret (generated by bootstrap job, static until rotated)
#    Contains: internal-http-ca.crt, node-extra-ca-bundle.crt,
#              api-gateway.crt, api-gateway.key,
#              topology-service.crt, topology-service.key,
#              alerts-service.crt, alerts-service.key,
#              ... (one cert/key pair per service)
apiVersion: v1
kind: Secret
metadata:
  name: internal-http-pki
  namespace: veyviz
type: Opaque
# All services mount as: mountPath: /run/internal-http-pki, readOnly: true
```

**Generation (bootstrap, run once into a temp pod or CI job):**

```bash
# Generate internal CA + per-service certs
openssl genrsa -out internal-http-ca.key 2048
openssl req -new -x509 -key internal-http-ca.key -out internal-http-ca.crt \
  -subj "/CN=veyviz-internal-ca" -days 3650

for SVC in api-gateway-core topology-service alerts-service analytics-service \
           forensics-service recordings-service reports-service watchlist-service \
           signaling mqtt-bridge cloud-processor live-transcoder; do
  openssl genrsa -out ${SVC}.key 2048
  openssl req -new -key ${SVC}.key -out ${SVC}.csr -subj "/CN=${SVC}"
  openssl x509 -req -in ${SVC}.csr -CA internal-http-ca.crt -CAkey internal-http-ca.key \
    -CAcreateserial -out ${SVC}.crt -days 730
done

cat internal-http-ca.crt > node-extra-ca-bundle.crt  # add any other trusted CAs
kubectl create secret generic internal-http-pki -n veyviz --from-file=.
```

**Exit criterion (Phase 1):**

- All 12 services start without `INTERNAL_SERVICE_TOKEN is required` error
- `kubectl logs topology-service` shows no TLS asset missing error
- api-gateway returns 200 on `POST /api/internal/live-transcoder/ready-sources` from within live-transcoder pod

---

### P2-C: Analytics Redis Streams and Realtime Fanout

**Finding (confirmed — analytics.service.ts:33–36, reviewer-verified: PERIMETER_STREAM_KEY, FOOTFALL_STREAM_KEY, ANALYTICS_STREAM_KEY):**

analytics-service consumes Redis streams (`XREAD`/`XREADGROUP`) for perimeter occupancy and footfall events, and fans out realtime data via WebSocket backed by Redis pub/sub. v22 treats analytics as a load-test target only.

**Confirmed runtime requirements:**

| Env var                | Required     | Notes                                             |
| ---------------------- | ------------ | ------------------------------------------------- |
| Redis URL              | **Required** | Shared Redis — same instance as alerts/watchlist  |
| `PERIMETER_STREAM_KEY` | Required     | Redis stream for perimeter occupancy events       |
| `FOOTFALL_STREAM_KEY`  | Required     | Redis stream for footfall entry/exit events       |
| `ANALYTICS_STREAM_KEY` | Optional     | Additional analytics events stream                |
| WebSocket port         | Required     | `RealtimeWsService` — backs live dashboard fanout |

**Migration risk:** Analytics API latency can look fine while perimeter/footfall data never arrives (empty streams or wrong key). Exit test must verify end-to-end.

**Feature parity additions:**

| Feature                   | Migration-critical requirements                                                                                         | Exit test                                | Pass condition                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| Perimeter stream ingest   | `PERIMETER_STREAM_KEY`, Redis connectivity                                                                              | Trigger a perimeter event from connector | Event appears in analytics aggregation within 5s    |
| Footfall stream ingest    | `FOOTFALL_STREAM_KEY`, Redis connectivity                                                                               | Trigger a footfall entry from connector  | Footfall count increments in analytics API response |
| Realtime dashboard fanout | `RealtimeWsService`, Redis pub/sub                                                                                      | Open analytics dashboard; trigger event  | Dashboard updates < 3s without browser refresh      |
| Exit criterion additions  | `PERIMETER_STREAM_KEY`, `FOOTFALL_STREAM_KEY` in Helm values; verify Redis key names match cloud-processor publish keys | —                                        | —                                                   |

---

### P2-D: Alerts Full Delivery and Storage Surface

**Finding (confirmed — alerts/src/notification.service.ts:40–133, alerts/src/app.service.ts:134–166, :362–377):**

alerts-service has a larger surface than websocket fanout alone. v22 feature matrix covers only the realtime WS channel.

**Confirmed migration-critical env vars:**

| Env var                                                                        | Required                   | Behavior if missing                                                      |
| ------------------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------------------ |
| `WATCHLIST_REDIS_URL`                                                          | **Required for realtime**  | Redis disabled; `alert realtime fanout is disabled` (app.service.ts:158) |
| `ALERTS_EVENT_CHANNEL`                                                         | Optional                   | Default `alerts:realtime` Redis pub/sub channel                          |
| `GCS_ALERTS_BUCKET`                                                            | Optional                   | If set + storage enabled: inline `data:` snapshots uploaded to GCS       |
| `ALERT_SNAPSHOT_ALLOWED_HOSTS`                                                 | Optional                   | SSRF allowlist for snapshot URL fetching; empty = no allowlist           |
| `ALERT_SNAPSHOT_FETCH_TIMEOUT_MS`                                              | Optional                   | Default 5000ms                                                           |
| `ALERT_SNAPSHOT_FETCH_MAX_BYTES`                                               | Optional                   | Default 2MB                                                              |
| `ALERTS_EMAIL_ENABLED=true`                                                    | Optional                   | Enables per-alert email delivery                                         |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_PORT`, `SMTP_SECURE` | Required if email enabled  | `ALERTS_EMAIL_ENABLED true but SMTP config incomplete` warn (line 128)   |
| `ALERTS_TWILIO_ENABLED=true`                                                   | Optional                   | Enables WhatsApp notifications                                           |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`              | Required if Twilio enabled | `TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN missing` warn (line 92)         |

> **Note:** alerts-service SMTP is separate from reports-service SMTP — alerts may use a different sender identity or relay. They share the same env var names but should be separate K8s Secrets unless the same SMTP account is used for both.

**Feature parity additions:**

| Feature                  | Migration-critical requirements                                                                                                                                                  | Exit test                             | Pass condition                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------ |
| Alert realtime fanout    | `WATCHLIST_REDIS_URL`, `ALERTS_EVENT_CHANNEL`                                                                                                                                    | Trigger alert; open dashboard WS      | Alert appears < 3s                                     |
| Alert email delivery     | `ALERTS_EMAIL_ENABLED=true`, `SMTP_*`                                                                                                                                            | Trigger alert with email recipient    | Email received with snapshot if URL present            |
| Alert WhatsApp delivery  | `ALERTS_TWILIO_ENABLED=true`, `TWILIO_*`                                                                                                                                         | Trigger alert with WhatsApp recipient | WhatsApp message received                              |
| Snapshot attachment      | `ALERT_SNAPSHOT_ALLOWED_HOSTS` allowlist; snapshot URL reachable from cluster                                                                                                    | Submit alert with valid `snapshotUrl` | Email contains attached snapshot; no SSRF warn in logs |
| Inline snapshot upload   | `GCS_ALERTS_BUCKET`, `STORAGE_BACKEND=gcs`                                                                                                                                       | Submit alert with `data:` snapshotUrl | Snapshot uploaded to GCS; signed URL in alert payload  |
| Exit criterion additions | `WATCHLIST_REDIS_URL`, `ALERTS_EVENT_CHANNEL`, `GCS_ALERTS_BUCKET`, `ALERT_SNAPSHOT_ALLOWED_HOSTS` in Helm values; separate SMTP K8s Secret for alerts if different from reports | —                                     | —                                                      |

---

### P2-E: Reports LLM Configuration — Correct Env Vars

**Finding (confirmed — report-summary-llm.service.ts:59–72, :136–157):**

The plan used `OPENAI_API_KEY` throughout. The actual env vars are:

| Env var                                | Required when LLM enabled | Default                     | Notes                                                                              |
| -------------------------------------- | ------------------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| `REPORT_SUMMARY_LLM_ENABLED`           | **Gate**                  | `false`                     | Must be `"true"` to enable (line 137: `/^true$/i.test(...)`)                       |
| `REPORT_SUMMARY_LLM_API_KEY`           | **Required**              | —                           | Logs warn + returns null if missing (line 63)                                      |
| `REPORT_SUMMARY_LLM_MODEL`             | **Required**              | —                           | Logs warn + returns null if missing (line 64)                                      |
| `REPORT_SUMMARY_LLM_PROVIDER`          | Optional                  | `openai`                    | Only `openai` currently supported; other values log warn and return null (line 70) |
| `REPORT_SUMMARY_LLM_BASE_URL`          | Optional                  | `https://api.openai.com/v1` | Use for Azure OpenAI, proxy, or self-hosted compatible endpoint                    |
| `REPORT_SUMMARY_LLM_TIMEOUT_MS`        | Optional                  | `8000`                      |                                                                                    |
| `REPORT_SUMMARY_LLM_MAX_OUTPUT_TOKENS` | Optional                  | `180`                       |                                                                                    |
| `REPORT_SUMMARY_LLM_TEMPERATURE`       | Optional                  | `0.2`                       |                                                                                    |

`OPENAI_API_KEY` is **not read by the service at all**. Setting it has no effect.
