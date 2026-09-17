# Staging ingest mTLS pre-fix evidence

This report was completed before any source, DNS, GCP, Kubernetes, certificate, secret, or traffic mutation.

- Source SHA: `3892e144379002a69f288db7171523b3793f12a5`
- Measurement window: `2026-08-31T06:33:48Z` to `2026-08-31T12:16:06+05:30`
- Target: `veyviz-staging`
- Host: `ingest-staging.veyviz.com`

## Human conclusion

**CONFIRMED:** DNS points to the intended reserved ingest IP `136.69.109.31`, but no global forwarding rule binds that IP on TCP 443. The intended target HTTPS proxy, active server certificate and certificate map, strict `REJECT_INVALID` ServerTlsPolicy, non-empty TrustConfig, URL map, healthy backend services, and current standalone NEGs already exist downstream. The missing listener is blocked by the current `IN_USE_ADDRESSES` quota (`4/4`), not by the static-address quota (`2/8`) or global external-managed forwarding-rule quota (`1/15`). No address role may be removed merely to make capacity.

The current client registry and the AI service's actual runtime could not be inspected because no authenticated staging administrator session or runtime resource identifier was available. Therefore existing-client identity and valid-client positive proof remain **UNKNOWN**, not assumed.

## Evidence matrix

| Item | Finding | Evidence |
|---|---|---|
| DNS IP | **CONFIRMED** | Local resolver, `8.8.8.8`, and `1.1.1.1` all return `136.69.109.31`. |
| Expected Terraform ingest IP | **CONFIRMED** | Current Terraform state expects `136.69.109.31`; reservation `veyviz-staging-ingest-ip` is global, Premium, `RESERVED`, and has no user. |
| Forwarding rule | **REFUTED** | No global TCP rule binds `136.69.109.31:443`; intended rule `veyviz-staging-ingest-https` is `NOT_FOUND`. |
| Target proxy | **CONFIRMED** | `veyviz-staging-ingest` references the intended ingest URL map, certificate map, and strict ServerTlsPolicy. |
| Server certificate | **CONFIRMED in GCP / UNKNOWN externally** | Managed certificate is `ACTIVE`, authorization is `AUTHORIZED`, and it covers exactly `ingest-staging.veyviz.com`; external handshake receives no peer certificate because no GCP forwarding rule serves the reserved IP. |
| Certificate map | **CONFIRMED** | Intended map entry is `ACTIVE` for the ingest hostname. |
| ServerTlsPolicy | **CONFIRMED** | Client validation is `REJECT_INVALID`; Terraform state records `allow_open=false`. |
| TrustConfig | **CONFIRMED** | Non-empty: one trust store, two anchors, zero intermediates. No certificate material was printed. |
| URL map | **CONFIRMED** | General ingest traffic routes to core; alert-media traffic routes to alerts. |
| Backend/NEG | **CONFIRMED — HEALTHY** | Both backend services are healthy. Both standalone NEGs contain exactly the current ready API Gateway endpoint on port 3001. |
| API Gateway | **CONFIRMED** | Core and alerts deployments and pods are Ready; Services select the intended pods; EndpointSlices are current; health check is HTTP `/api/healthz` on port 3001. |
| Public bypass | **REFUTED** | No public API Gateway Service or Gateway API route; browser URL map has no ingest backend route; direct browser-host API calls require authentication, including spoofed ingress headers. |
| Service client | **UNKNOWN** | Authenticated client list/detail could not be read. ID, tenant, status, purposes, and effective permissions are unproven. |
| Client certificate | **UNKNOWN** | Active status, validity, revocation, duplicate-active state, and runtime fingerprint match are unproven. |
| Safe application route | **CONFIRMED conditionally** | `GET /ingest-api/api/topology/snapshot` is read-only and requires `topology.sync.read`; `topology_sync` grants that permission, but this client's purposes are unproven. |
| AI runtime credential availability | **UNKNOWN** | No approved resource identifier for the actual AI runtime was discoverable; no credential material was accessed. |
| TCP from external host | **CONFIRMED connection, not listener ownership** | TCP connect to `136.69.109.31:443` returned success, then TLS reset. Authoritative GCP inventory proves the intended forwarding rule is absent, so this is not proof of the intended listener. |
| No-client request | **CONFIRMED rejected / UNKNOWN mTLS cause** | TLS ended with EOF/reset before a server certificate. Rejection is not accepted as strict-mTLS proof while the intended listener is absent. |
| Untrusted self-signed request | **CONFIRMED rejected / UNKNOWN TrustConfig cause** | Ephemeral untrusted client could not complete TLS, but failure occurred before peer-certificate exchange. Temporary material was removed. |
| Valid registered client | **UNKNOWN / UNRUN** | No execution channel from the actual AI GCP runtime was available. |

## Frontend and address dependency graph

```text
ingest-staging.veyviz.com
  -> 136.69.109.31
  -> veyviz-staging-ingest-ip (global Premium reservation)
  -X-> veyviz-staging-ingest-https :443 (missing Terraform-owned rule)
  -> veyviz-staging-ingest target HTTPS proxy
  -> active certificate map + strict ServerTlsPolicy
  -> non-empty TrustConfig
  -> ingest URL map
  -> healthy core/alerts backend services
  -> current core/alerts standalone NEGs
  -> Ready API Gateway pods
```

| Public IP | Current consumer | Source/state owner | Intended role |
|---|---|---|---|
| `8.233.188.49` | Browser HTTPS rule | Terraform global edge | Browser HTTPS |
| `136.69.109.31` | No forwarding-rule consumer | Terraform global edge | Strict-mTLS ingest HTTPS |
| `34.47.148.169` | Machine-ingress TCP, TURN TCP, TURN UDP rules | Terraform foundation reservation; Helm/GKE consumers | Media/connectivity |
| `34.180.5.159` | Cloud NAT | Terraform foundation | Private-node egress |

**CONFIRMED:** four forwarding rules currently consume the full `IN_USE_ADDRESSES` quota: browser HTTPS, machine-ingress TCP, TURN TCP, and TURN UDP. Whether any media/connectivity rule is an unintended duplicate must be established from current source and a saved Terraform plan before mutation. The browser, ingest, media, and NAT address roles are all preserved.

## Root cause and remaining unknowns

- **CONFIRMED root cause:** the intended ingest forwarding rule is absent, and current `IN_USE_ADDRESSES` capacity is exhausted.
- **CONFIRMED source drift:** the staging Helm profile omits `tenant.domains.ingest`, so rendered runtime configuration falls back to a stale default.
- **CONFIRMED verifier defect:** `verify-greenfield-dns-tls.mjs` applies normal browser TLS success semantics to the strict-mTLS ingest host and does not represent server-certificate inspection, expected no-client rejection, and valid-client proof separately.
- **UNKNOWN:** whether a current, source-owned public forwarding rule is an unintended duplicate that can be removed without changing browser, ingest, media, or NAT roles.
- **UNKNOWN:** existing service-client record and certificate state.
- **UNKNOWN:** actual AI runtime location and availability of its matching existing certificate/private key.

## Pre-change TURN-over-TCP behavior

**CONFIRMED:** before changing Service ownership, the existing public TURN TCP path was exercised
from the running coturn pod through `turn-staging.veyviz.com:3478`. A short-lived REST credential
was derived in memory from the mounted secret. An RFC 5766 probe then:

1. completed the long-term-credential challenge;
2. allocated a UDP relay over the public TCP control connection;
3. created permission for a public STUN peer; and
4. sent a STUN binding request through the relay and received the response as a TURN data
   indication.

```text
turn_tcp_connect=PASS
turn_tcp_allocate=PASS
turn_public_peer_permission=PASS
turn_tcp_media_round_trip=PASS bytes=32
```

The probe emitted no username, password, static secret, certificate, or private-key material. This
is the behavioral baseline that must pass again after Helm moves TURN TCP behind the
machine-ingress HAProxy.

## Exact sanitized evidence commands

```powershell
rtk git fetch origin
rtk git rev-parse origin/integration/mtp
rtk git worktree list --porcelain
rtk git branch --all --list '*ingest*'
rtk git status --short --branch

rtk powershell -NoProfile -Command "Resolve-DnsName -Name 'ingest-staging.veyviz.com' -Type A -DnsOnly | Where-Object Type -eq 'A' | Select-Object Name,IPAddress | ConvertTo-Json -Compress"
rtk powershell -NoProfile -Command "Resolve-DnsName -Name 'ingest-staging.veyviz.com' -Type A -Server '8.8.8.8' -DnsOnly | Where-Object Type -eq 'A' | Select-Object Name,IPAddress | ConvertTo-Json -Compress"
rtk powershell -NoProfile -Command "Resolve-DnsName -Name 'ingest-staging.veyviz.com' -Type A -Server '1.1.1.1' -DnsOnly | Where-Object Type -eq 'A' | Select-Object Name,IPAddress | ConvertTo-Json -Compress"

rtk proxy gcloud compute addresses list --project=veyviz-staging --format='json(name,address,addressType,status,users,region,networkTier,description)'
rtk proxy gcloud compute forwarding-rules list --project=veyviz-staging --format='json(name,IPAddress,IPProtocol,portRange,ports,loadBalancingScheme,networkTier,target,region,backendService,description)'
rtk proxy gcloud compute forwarding-rules describe veyviz-staging-ingest-https --global --project=veyviz-staging --format='json(name,IPAddress,IPProtocol,portRange,target,loadBalancingScheme,networkTier)'
rtk proxy gcloud compute target-https-proxies describe veyviz-staging-ingest --global --project=veyviz-staging --format='json(name,urlMap,certificateMap,serverTlsPolicy)'
rtk proxy gcloud certificate-manager certificates list --location=global --project=veyviz-staging --format='json(name,managed.domains,managed.state,managed.authorizationAttemptInfo)'
rtk proxy gcloud certificate-manager maps entries list --map=veyviz-staging-ingest-map --location=global --project=veyviz-staging --format='json(name,hostname,certificates,state)'
rtk proxy gcloud network-security server-tls-policies describe veyviz-staging-ingest-mtls --location=global --project=veyviz-staging --format='json(name,allowOpen,mtlsPolicy.clientValidationMode,mtlsPolicy.clientValidationTrustConfig)'
rtk proxy gcloud certificate-manager trust-configs describe veyviz-staging-service-client-mtls --location=global --project=veyviz-staging --format=json
rtk proxy gcloud compute project-info describe --project=veyviz-staging --format=json

rtk kubectl -n veyviz-staging get deployment api-gateway-core api-gateway-alerts -o wide
rtk kubectl -n veyviz-staging get pods -l app.kubernetes.io/name=api-gateway-core -o wide
rtk kubectl -n veyviz-staging get pods -l app.kubernetes.io/name=api-gateway-alerts -o wide
rtk kubectl -n veyviz-staging get service api-gateway-core-terraform-edge api-gateway-alerts-terraform-edge -o yaml
rtk kubectl -n veyviz-staging get endpointslices -l 'kubernetes.io/service-name in (api-gateway-core-terraform-edge,api-gateway-alerts-terraform-edge)' -o yaml
rtk proxy gcloud compute network-endpoint-groups list-network-endpoints veyviz-staging-ingest-api-gateway-core --zone=asia-south1-b --project=veyviz-staging --format=json
rtk proxy gcloud compute network-endpoint-groups list-network-endpoints veyviz-staging-ingest-api-gateway-alerts --zone=asia-south1-b --project=veyviz-staging --format=json
rtk proxy gcloud compute backend-services get-health veyviz-staging-ingest-api-core --global --project=veyviz-staging
rtk proxy gcloud compute backend-services get-health veyviz-staging-ingest-api-alerts --global --project=veyviz-staging
rtk proxy gcloud compute url-maps describe veyviz-staging-ingest --global --project=veyviz-staging --format=json

rtk proxy powershell -NoProfile -Command '$r = Test-NetConnection -ComputerName "ingest-staging.veyviz.com" -Port 443 -InformationLevel Detailed -WarningAction SilentlyContinue; [pscustomobject]@{RemoteAddress=[string]$r.RemoteAddress;RemotePort=$r.RemotePort;NameResolutionSucceeded=$r.NameResolutionSucceeded;TcpTestSucceeded=$r.TcpTestSucceeded} | ConvertTo-Json -Compress'
rtk proxy powershell -NoProfile -Command '& "C:\Program Files\Git\mingw64\bin\openssl.exe" s_client -connect "ingest-staging.veyviz.com:443" -servername "ingest-staging.veyviz.com" -verify_hostname "ingest-staging.veyviz.com" -verify_return_error -brief'

rtk kubectl get services -A -o wide
rtk kubectl get ingress -A -o wide
rtk kubectl get gateways.gateway.networking.k8s.io,httproutes.gateway.networking.k8s.io,tlsroutes.gateway.networking.k8s.io -A -o wide
rtk curl.exe --silent --show-error --max-time 15 --output NUL --write-out 'status=%{http_code} remote_ip=%{remote_ip}' https://staging.veyviz.com/api/topology/snapshot
rtk curl.exe --silent --show-error --max-time 15 --output NUL --write-out 'status=%{http_code} remote_ip=%{remote_ip}' https://ingest-staging.veyviz.com/ingest-api/api/topology/snapshot

rtk node -e "console.log(JSON.stringify({adminUser:Boolean(process.env.E2E_PROD_ADMIN_USERNAME),adminPassword:Boolean(process.env.E2E_PROD_ADMIN_PASSWORD)}))"
```

No sensitive value or credential material was recorded.
