# Kubernetes Connectivity And Ingress

This guide turns ADR-005 into an operator and implementation planning model for
the GKE migration. The first implemented GKE private machine-media path is the
Tailscale-backed machine ingress for raw RTSP and MQTT/TLS.

## Goals

- Make tenant connectivity explicit in the deployment profile.
- Keep browser HTTPS, machine control, and media ingest as separate surfaces.
- Preserve Tailscale as the default self-serve path.
- Support customer VPN, dual mode, and public mTLS without hardcoding one mode.
- Keep raw media and infrastructure ports private unless an exception is
  approved.

## Non-Goals

- No broad code migration.
- No Kubernetes manifest implementation in this document.
- No public RTSP-by-default design.
- No full service mesh requirement for phase 1.
- No customer LAN routing into shared-tier networking.

## Network Surfaces

| Surface             | Public?                                | Primary protocol                | Identity                                        | Notes                                  |
| ------------------- | -------------------------------------- | ------------------------------- | ----------------------------------------------- | -------------------------------------- |
| Browser app         | yes                                    | HTTPS                           | OIDC session/JWT                                | shared or premium public Gateway       |
| Browser APIs        | yes                                    | HTTPS/WSS                       | OIDC/JWT                                        | tenant extracted and authorized by app |
| Browser playback    | yes                                    | HTTPS WHEP, TURN fallback       | OIDC/JWT plus media tickets                     | TURN is separate from HTTPS ingress    |
| Connector bootstrap | yes or private                         | HTTPS                           | one-time token, then device cert                | public route allowed with tight limits |
| Machine ingest API  | private preferred, public-mTLS allowed | HTTPS                           | client certificate                              | tenant/client bound cert identity      |
| RTSP publish        | private                                | RTSP over TCP                   | short-lived publish ticket plus device identity | no public default                      |
| RTSP machine read   | private                                | RTSP over TCP                   | short-lived read ticket                         | AI readers use ticket flow             |
| MQTT/device control | private                                | MQTT/TLS or private broker path | device certificate                              | no shared public broker default        |
| Redis and databases | no                                     | internal                        | workload identity/service auth                  | never exposed to tenants or connectors |

## Connectivity Abstraction

Every tenant deployment profile should carry a connectivity block. The platform
can render this into Gateway routes, private access wiring, secrets references,
NetworkPolicy, and runtime URLs.

```yaml
connectivity:
  mode: tailscale # tailscale | customer-vpn | dual | public-mtls
  primaryPath: tailscale
  fallbackPath: null
  publicHttps:
    exposure: shared # shared | dedicated
    hostnames:
      - demo.app.veyviz.com
    staticExternalIp: shared # shared | dedicated | none
    mtlsMachineIngress: false
  privateIngress:
    enabled: true
    dnsZone: cell-a.private.veyviz.internal
    mediaPublishEndpoint: rtsp-ingest.cell-a.private.veyviz.internal:8554
    mqttEndpoint: mqtt.cell-a.private.veyviz.internal:8883
    redisDirect: false
  mediaPath:
    ingest: connector-private-push
    directPullAllowed: false
    viewerRead: public-whep-with-turn-fallback
    aiRead: private-rtsp-ticket
```

Rules:

- `mode` is tenant intent.
- `primaryPath` controls generated runtime URLs and runbooks.
- `fallbackPath` is only set for `dual`.
- `publicHttps.staticExternalIp` does not imply static TURN, VPN, or egress IPs.
- `privateIngress.redisDirect` stays `false`.

## Mode Details

### tailscale

Default self-serve mode.

Use when:

- tenant is shared tier
- customer is behind NAT or CGNAT
- customer needs fast onboarding
- customer cannot complete enterprise VPN setup

Traffic pattern:

```text
connector -> Tailscale -> machine-ingress TCP gateway -> MediaMTX/VerneMQ
```

Required controls:

- short-lived enrollment keys
- role and tenant/site tags
- ACLs that allow only approved private ingress ports
- no connector-to-connector traffic
- no direct database or Redis access
- audit of device enrollment and revocation

GKE implementation:

- Namespace: `veyviz-machine-ingress`
- Namespace role label: `platform.veyviz.com/namespace-role=machine-ingress`
- Tailscale `ProxyGroup`: `veyviz-machine-ingress-prod`, cluster-scoped,
  `spec.type=ingress`, at least 2 replicas
- Tailscale Service: `machine-ingress-tailnet`, `type=LoadBalancer`,
  `loadBalancerClass=tailscale`, `allocateLoadBalancerNodePorts=false`
- Exposed ports: TCP `8554` for RTSP publish/read tickets, TCP `8883` for
  MQTT/TLS command, state, health, and stream-policy traffic
- RTSP read access must use short-lived signed read tickets. Static shared
  viewer credentials and pod-CIDR read bypasses are disabled for production
  machine ingress.
- TCP gateway backend targets:
  - `mediamtx.<tenant-namespace>.svc.cluster.local:8554`
  - `vernemq.<tenant-namespace>.svc.cluster.local:8883`

Tailnet controls required before rollout:

- Kubernetes operator OAuth scopes: Services write, Devices Core write, and
  Auth Keys write
- Operator tag: `tag:veyviz-k8s-operator`
- Proxy/device tags owned in ACL policy:
  - `tag:veyviz-k8s-prod-proxy`
  - `tag:veyviz-machine-ingress-prod`
  - `tag:veyviz-connector-prod`
- Grants allow connector devices only to
  `tag:veyviz-machine-ingress-prod` on `tcp:8554` and `tcp:8883`
- Connectors may use ICMP to the proxy tag for diagnostics, but no application
  TCP access is granted to `tag:veyviz-k8s-prod-proxy`

Private endpoints exposed through this path:

- RTSP publish ingress
- MQTT/device-control ingress
- optional support access when enabled

Connector bootstrap and publish-ticket APIs remain HTTPS on the public
`hubingest.veyviz.com` machine surface with strict service-client/device auth.
Raw RTSP and MQTT do not use public HTTPS Gateway resources.

### customer-vpn

Enterprise private-network mode.

Use when:

- customer requires site-to-cloud private connectivity
- customer has firewall or network team support
- customer needs routable private access to a premium cell
- procurement/compliance does not accept Tailscale as the primary path

Traffic pattern:

```text
customer site subnet -> VPN/SD-WAN/private handoff -> premium cell VPC -> private ingress
```

Required controls:

- route inventory per tenant
- explicit source and destination CIDRs
- firewall rules per service port
- private DNS for cell ingress endpoints
- subnet-overlap review before any direct pull
- health checks and tunnel status in tenant operations runbook

Default media pattern remains connector private push. Direct pull from customer
DVRs is an exception.

### dual

Two private paths exist.

Use when:

- migrating from Tailscale to customer VPN
- providing enterprise fallback
- proving VPN stability before cutting over

Required controls:

- `primaryPath` and `fallbackPath` in tenant contract
- route precedence documented
- publisher ownership documented
- no duplicate active publishers to the same MediaMTX path unless explicitly
  designed
- rollback steps for switching generated private endpoints back to fallback

Example:

```yaml
connectivity:
  mode: dual
  primaryPath: customer-vpn
  fallbackPath: tailscale
```

### public-mtls

Public machine HTTPS with client certificate authentication.

Use when:

- customer cannot run Tailscale
- customer cannot establish VPN
- integration only needs HTTPS APIs, not private media transport
- customer or partner can manage client certificates

Traffic pattern:

```text
machine client -> public mTLS hostname -> machine-ingress route -> approved APIs
```

Required controls:

- separate machine hostname, for example `ingest.customer.example`
- client certificate required at ingress
- certificate SAN bound to tenant and client id
- request size limits
- WAF and rate limits
- replay protection for webhook-style writes where applicable
- audit trail for certificate enrollment, rotation, and revocation

Allowed:

- bootstrap certificate exchange
- certificate rotation
- alert/media metadata ingest
- signed file upload coordination
- watchlist or analytics sync APIs when enabled

Not allowed by default:

- raw RTSP publish
- direct Redis
- direct MQTT
- database access
- broad internal API access

## Public HTTPS Ingress Model

### Gateway Shape

Use one public HTTPS edge per cell.

Shared tier:

- one shared Gateway for the shared cell
- shared static IP
- shared WAF policy with tenant-aware route limits
- hostnames such as `tenant.app.veyviz.com`

Premium cell:

- cell-scoped Gateway
- optional tenant-dedicated static IP
- tenant-specific WAF/rate policy when needed
- custom hostnames supported

Dedicated cluster:

- cluster-scoped Gateway and networking
- only for explicit contract, scale, compliance, or routing need

### Hostname Classes

| Hostname class      | Example                      | Purpose               | Controls                                     |
| ------------------- | ---------------------------- | --------------------- | -------------------------------------------- |
| app                 | `customer.app.veyviz.com`    | web and browser APIs  | OIDC/JWT, WAF, rate limits                   |
| custom app          | `app.customer.example`       | premium custom domain | dedicated cert, optional dedicated IP        |
| idp public          | `idp.customer.example`       | OIDC login            | public OIDC paths only                       |
| idp admin           | `idp-admin.customer.example` | admin console         | IP allowlist or private path plus outer auth |
| ingest mTLS         | `ingest.customer.example`    | machine HTTPS APIs    | client certificate required                  |
| connector bootstrap | `connect.customer.example`   | installer/bootstrap   | one-time token, rate limits                  |

### Route Classes

Public HTTPS routes:

- `/` and web assets to `web`
- `/api/*` and `/web-api/*` to API gateways
- `/ws/*` to websocket-capable gateway services
- `/keycloak/*` public OIDC paths to Keycloak
- `/whep/*` to MediaMTX/WHEP or media gateway
- `/connector-bootstrap/*` to connector bootstrap
- `/ingest-api/*` only on mTLS hostnames

Do not route:

- `:8554` RTSP
- Redis
- Mongo/Postgres
- VerneMQ raw listener
- internal actuator/metrics ports

### TLS And mTLS

Browser hosts:

- server TLS only
- OIDC and application authorization enforce user identity
- HSTS after domain ownership and rollout are stable

Machine mTLS hosts:

- edge requires client certificate
- certificate chain maps to tenant/client
- downstream services receive verified identity through trusted headers or
  internal token exchange
- application layer still validates tenant authorization

## Private Machine And Media Strategy

### Default Media Ingest

```text
customer camera or DVR
-> connector local RTSP pull
-> connector private push
-> private RTSP ingress
-> MediaMTX
```

Why:

- avoids exposing DVRs
- avoids shared-tier subnet overlap
- works behind NAT
- keeps raw RTSP off public internet
- keeps device auth and stream tickets under Hub control

### Direct Pull

Direct cloud pull from customer DVRs is premium-only by review.

Allow only when:

- customer subnet inventory is known
- routes do not collide, or NAT/translation is designed
- customer firewall rules are explicit
- puller workload is tenant/cell isolated
- operational owner accepts camera reachability support burden

Do not allow direct pull in shared tier.

### MQTT And Device Control

MQTT or device-control paths are private by default.

Rules:

- device certificate required
- tenant/site identity in certificate or auth context
- no shared unauthenticated broker
- no public raw MQTT listener in phase 1 unless a separate ADR approves it
- connector state and control stay scoped to tenant/site topics

### AI And Machine Readers

AI services read Hub media through ticketed RTSP access, usually on private
networking.

Rules:

- reader asks Hub for a short-lived RTSP read ticket
- Hub returns private base URL and credentials
- AI readers do not reuse connector publish tickets
- public-mTLS can be used for AI metadata ingest, not default RTSP read

## Dedicated Static External IP Decision

Use this decision table.

| Condition                                                       | Dedicated HTTPS IP? | Notes                                          |
| --------------------------------------------------------------- | ------------------- | ---------------------------------------------- |
| shared-tier tenant with standard subdomain                      | no                  | use shared Gateway/IP                          |
| premium custom domain only                                      | maybe               | use dedicated IP only if operations require it |
| customer allowlists Veyviz HTTPS ingress IP                     | yes                 | common enterprise requirement                  |
| public-mTLS machine ingress with strict tenant audit            | yes                 | isolates certificate and WAF policy boundary   |
| tenant-specific WAF/rate policy and incident isolation required | yes                 | premium-cell fit                               |
| high traffic or noisy-neighbor concern                          | yes                 | verify capacity and cost                       |
| need stable outbound callback IP                                | no                  | use egress NAT, not ingress IP                 |
| need TURN stability                                             | no                  | plan TURN IP separately                        |
| need private RTSP reachability                                  | no                  | use Tailscale/VPN/private ingress              |
| need VPN endpoint                                               | no                  | VPN gateway IP is separate                     |

Premium tenant default:

- shared/cell IP unless one `yes` condition applies
- dedicated IP recorded in tenant deployment profile
- DNS, certificate, WAF policy, and rollback owner recorded together

## Shared Tier Network Profile

Use shared tier for cost-efficient multi-tenant cells.

Default decisions:

- shared public HTTPS Gateway
- shared static HTTPS IP
- Tailscale private connector path
- connector private push for media
- no customer VPN into shared VPC
- no customer LAN routes
- no direct cloud-to-DVR pull
- shared public-mTLS edge only for low-risk machine APIs and tenant-bound certs
- NetworkPolicy denies cross-tenant and cross-pack traffic unless allowed
- app authz and tenant scoping remain mandatory

Typical shared-tier flow:

```text
browser -> shared public Gateway -> web/API
connector -> Tailscale -> shared private access gateway -> media/MQTT/API
```

## Premium-Cell Network Profile

Use premium cells for higher isolation or enterprise connectivity.

Default decisions:

- cell-scoped public Gateway
- optional dedicated static HTTPS IP
- dedicated WAF/rate policy when needed
- customer VPN supported
- dual mode supported
- private DNS and internal load balancing
- connector private push remains default
- direct pull only after routing review
- stricter NetworkPolicy and service allowlists
- cell-specific operations and rollback runbook

Typical premium-cell flow:

```text
browser -> premium public Gateway -> tenant web/API
connector -> customer VPN or Tailscale -> premium private ingress -> media/MQTT/API
```

## Migration Checklist

Before broadening the manifests:

1. Define the TenantDeploymentProfile schema fields for connectivity.
2. Keep the current Kubernetes tailnet termination pattern as the Tailscale
   operator LoadBalancer Service plus HA ProxyGroup for raw machine media.
3. Choose the public Gateway implementation for shared and premium cells.
4. Define private ingress service names and DNS conventions.
5. Decide how mTLS client identity is passed from edge to API services.
6. Create static IP allocation rules in the tenant onboarding runbook.
7. Create route-overlap review for premium direct pull.
8. Confirm current public RTSP examples are removed or marked compatibility-only
   before production migration.

## Blockers To Resolve Before Broad Implementation

- Prior migration ADR files referenced by the supervisor pack were not present in
  this checkout when this document was created.
- Exact Gateway implementation is not yet selected.
- TenantDeploymentProfile CRD/schema is not yet defined in repo code.
- Premium-cell physical boundary is not yet frozen: namespace set, cluster cell,
  or dedicated cluster for first pilot.
