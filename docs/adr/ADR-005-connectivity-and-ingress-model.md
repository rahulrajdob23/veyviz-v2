# ADR-005: Connectivity And Ingress Model

Status: Accepted for Kubernetes migration planning

Date: 2026-04-24

## Context

Veyviz Hub is moving from a VM/Docker Compose deployment to GKE Standard with
cell-based multi-tenancy. The migration supervisor pack requires the tenant
deployment contract to drive connectivity mode, isolation tier, deployed
capability packs, and environment profile.

The current product already separates human auth from machine auth and has a
connector/media contract based on:

- browser and user traffic over public HTTPS
- connector machine identity through device mTLS
- short-lived RTSP publish and read tickets
- private RTSP/MQTT connectivity where possible
- MediaMTX used as the media ingress and playback broker

The VM-era docs also contain older examples where public hostnames expose RTSP
publish URLs. That is not the target Kubernetes posture.

## Decision

Define connectivity as a tenant deployment-profile attribute, not as a hardcoded
environment assumption.

Supported connectivity modes:

| Mode           | Meaning                                                                                                                        | Default tier fit                                | Primary use                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------ |
| `tailscale`    | Customer connector joins a Veyviz-controlled tailnet and reaches private cell ingress through tailnet ACLs.                    | shared-tier and premium-cell                    | default self-serve site onboarding               |
| `customer-vpn` | Customer network connects to a Veyviz private cell by HA VPN, Interconnect, SD-WAN handoff, or equivalent routed private path. | premium-cell                                    | enterprise private network onboarding            |
| `dual`         | Tenant has both Tailscale and customer VPN paths, with one declared primary and the other declared fallback or migration path. | premium-cell                                    | migration, resilience, enterprise transition     |
| `public-mtls`  | Machine clients use a public HTTPS endpoint that requires tenant-bound client certificates.                                    | shared-tier or premium-cell with extra controls | customers that cannot provide private networking |

The tenant contract should express these choices as logical intent. Kubernetes
manifests, Gateway routes, private access gateways, and runtime configuration
are derived from that intent.

Example contract shape:

```yaml
environmentProfile: prod
isolationTier: premium-cell
connectivity:
  mode: dual
  primaryPath: customer-vpn
  fallbackPath: tailscale
  publicHttps:
    hostnames:
      - app.customer.example
    staticExternalIp: dedicated
    mtlsMachineIngress: false
  privateIngress:
    machineControl: true
    mediaPublish: true
    mqtt: true
    redisDirect: false
  mediaPath:
    ingest: connector-private-push
    aiRead: private-rtsp-ticket
    viewerRead: public-whep-with-turn-fallback
```

### Public HTTPS Ingress

Public HTTPS is the control-plane entry for human users, browser clients, OIDC,
tenant APIs, browser websockets, connector bootstrap, and browser playback APIs.

Kubernetes target model:

- one regional public HTTPS Gateway per shared cell or premium cell
- HTTP redirects to HTTPS
- host-based routing for tenant app hosts
- path-based routing only inside a host once tenant identity is already clear
- TLS certificates managed per environment/cell/tenant hostname
- Cloud Armor or equivalent WAF/rate policy at the external edge
- separate admin hostnames for admin surfaces such as Keycloak admin
- mTLS only on dedicated machine-ingress hostnames, not on normal browser hosts

Public HTTPS may route to:

- web
- API gateways
- Keycloak public OIDC routes
- websocket routes
- WHEP/browser media routes
- connector bootstrap routes
- public-mTLS machine ingest routes when the mode allows it

Public HTTPS must not expose:

- Redis
- MongoDB or PostgreSQL
- raw MQTT
- raw RTSP publish ingress
- internal service-to-service ports

TURN is an edge media service, not part of the public HTTPS control plane. It
may need its own UDP/TCP listeners and static addressing decisions.

### Private Machine And Media Paths

The default media posture is connector local-pull plus private push:

```text
DVR/NVR on customer LAN
-> Veyviz connector on customer site
-> private path: Tailscale or customer VPN
-> Kubernetes private media ingress
-> MediaMTX
-> private RTSP readers or public WHEP/browser playback
```

Rules:

- Customer cameras and DVRs stay behind the customer LAN.
- Shared-tier tenants do not route customer LAN subnets into the shared VPC.
- Media publish uses private ingress by default.
- Connectors obtain short-lived publish tickets through device-authenticated
  control APIs.
- RTSP read access for AI or machine readers uses short-lived read tickets.
- MQTT/device control is private where possible and certificate-bound.
- Redis remains internal only. External producers do not connect directly to
  Redis.
- Direct cloud-to-DVR pull is allowed only for premium-cell or dedicated-cluster
  designs where routes, NAT, customer firewall rules, and subnet overlap have
  been explicitly reviewed.

For `public-mtls`, the public path is HTTPS plus client certificate identity.
It is suitable for machine APIs, webhook-style ingest, metadata ingest, file
uploads, and connector bootstrap where private networking is impossible. It is
not the default answer for raw RTSP.

### Connectivity Mode Semantics

#### tailscale

`tailscale` is the default mode.

Expected implementation:

- Veyviz-controlled tailnet.
- Customer/site connectors use short-lived enrollment keys.
- Devices are tagged by role and, when needed, by tenant/site.
- Tailnet ACLs allow site connectors only to approved private ingress ports.
- Tailscale traffic terminates at a private-access gateway for the cell, then
  forwards to Kubernetes services through internal load balancing or cluster
  networking.

Chosen GKE implementation for raw machine media:

- Tailscale Kubernetes Operator `LoadBalancer` Service in
  `veyviz-machine-ingress`.
- Cluster-scoped Tailscale `ProxyGroup` named `veyviz-machine-ingress-prod`.
- Dedicated TCP gateway pods forward only:
  - RTSP `8554` to `mediamtx.<tenant-namespace>.svc.cluster.local:8554`
  - MQTT/TLS `8883` to `vernemq.<tenant-namespace>.svc.cluster.local:8883`
- The public HTTPS machine surface continues to handle connector bootstrap,
  publish-ticket requests, and webhook/API ingest. It does not route raw RTSP or
  raw MQTT.
- Hub issues and enforces short-lived RTSP publish/read tickets. Tailscale
  provides private reachability and network scoping, not business authorization.

Allowed flows:

- connector to publish-ticket API
- connector to RTSP private media ingress
- connector to MQTT/device-control endpoint
- approved support access when explicitly enabled

Denied flows:

- connector-to-connector traffic by default
- connector access to databases or Redis
- connector access across tenants

#### customer-vpn

`customer-vpn` is the enterprise private-network mode.

Expected implementation:

- customer routes to a Veyviz premium cell over HA VPN, Interconnect, SD-WAN, or
  equivalent private handoff
- Veyviz advertises only the minimum required cell prefixes
- customer advertises only approved site prefixes
- firewall policy permits only approved source/destination/port tuples
- private DNS names resolve to cell-private ingress addresses

Default media pattern remains connector private push. Direct pull is an
exception that requires explicit route and subnet review.

#### dual

`dual` means two private paths exist for one tenant.

Rules:

- Tenant contract declares `primaryPath` and `fallbackPath`.
- Active-active media publish is not assumed.
- Route precedence and health behavior are documented per tenant.
- Dual mode may be used during migration from Tailscale to customer VPN, or as a
  recovery path for enterprise tenants.
- Operators must avoid duplicate camera publishers for the same path unless the
  stream ownership model explicitly supports it.

#### public-mtls

`public-mtls` is a constrained machine-ingress mode.

Expected implementation:

- separate hostname from the browser app
- TLS client certificate required at the edge
- certificate identity bound to tenant and client id
- short-lived bootstrap flow for certificate enrollment
- rate limits, WAF policy, request-size limits, and audit logging
- only approved machine APIs exposed

Allowed flows:

- service-client bootstrap and certificate rotation
- external alert/media metadata ingest
- file upload or signed upload coordination
- watchlist or analytics integration APIs where explicitly enabled

Denied flows:

- direct Redis
- direct database
- raw MQTT unless a separate broker design is approved
- raw RTSP publish as a default pattern

## Dedicated Static External IP Policy

A premium tenant should receive a dedicated static external IP for the public
HTTPS control plane only when at least one of these is true:

- contract requires tenant-dedicated public ingress isolation
- customer security team must allowlist a stable inbound IP for HTTPS or mTLS
  machine ingress
- tenant uses a custom domain or BYO certificate with operational isolation
  requirements
- tenant needs a dedicated WAF/rate-limit policy or independent incident
  isolation at the edge
- traffic profile is large enough that shared ingress blast radius or noisy
  neighbor risk is material
- public-mTLS machine ingress requires strict tenant-specific audit and revocation
  boundaries

Do not allocate a dedicated static external IP merely for:

- shared-tier browser access
- vanity subdomain without allowlisting or isolation needs
- solving private RTSP, MQTT, or VPN reachability
- TURN/media UDP requirements
- static outbound egress allowlisting

Static outbound egress allowlisting is a separate Cloud NAT or egress-gateway
decision. TURN or VPN endpoints may need separate addresses and must be planned
per protocol.

## Shared-Tier Vs Premium-Cell Network Model

### Shared Tier

Shared tier uses a shared regional cluster/cell and shared public HTTPS ingress.

Network properties:

- shared public HTTPS Gateway and shared static IP by default
- tenant routing by hostname and tenant-aware application auth
- Tailscale is the default private connector path
- public-mTLS may use a shared edge with tenant-bound cert validation when risk
  is acceptable
- no customer LAN routing into the shared VPC
- no direct cloud-to-DVR pull
- private media publish only through approved private access gateway
- NetworkPolicy denies cross-tenant service access
- tenant isolation is enforced primarily by authz, namespace/service boundaries,
  NetworkPolicy, and data partitioning

### Premium Cell

Premium cell uses a tenant-dedicated or small-tenant-group cell with dedicated
networking controls.

Network properties:

- dedicated or cell-scoped public HTTPS Gateway
- optional dedicated static external IP
- dedicated WAF/rate policy and certificate set
- customer VPN supported
- dual connectivity supported
- private DNS and internal load balancing per cell
- stricter NetworkPolicy and service allowlists
- direct pull can be reviewed when subnet overlap and routing are solved
- per-cell operational blast radius for ingress, media, and machine paths

Dedicated cluster remains a separate tier and is only used when the tenant
contract, regulatory posture, scale, or network routing cannot fit safely inside
a premium cell.

## Consequences

Positive:

- Tenant connectivity becomes explicit and automatable.
- Tailscale remains the self-serve default without blocking enterprise VPN.
- Public browser ingress and private machine/media ingress have separate threat
  models.
- Public mTLS has a clear scope and does not become accidental public RTSP.
- Premium static IP allocation is tied to real operational need.

Tradeoffs:

- The platform must build a connectivity profile controller or equivalent
  GitOps generation step.
- Operators must maintain per-cell network inventory and route ownership.
- Dual mode adds runbook complexity and requires duplicate-publisher safeguards.
- Public mTLS still needs careful rate limiting and certificate lifecycle
  operations.

## Migration Guardrails

- Do not expose MediaMTX RTSP publish on the public HTTPS Gateway.
- Do not route shared-tier customer LANs into the shared VPC.
- Do not treat one static HTTPS IP as a solution for TURN, VPN, RTSP, or outbound
  egress.
- Keep human auth and machine auth separate.
- Keep Redis internal; use durable stores or explicit APIs for external
  workflows.
- Prefer private connector push over cloud pull until premium routing has been
  reviewed.

## Open Questions

- Exact Gateway API vs ingress-controller implementation per environment.
- TenantDeploymentProfile CRD schema and ownership.
- Whether premium-cell means one namespace set per tenant in a shared cluster or
  a small dedicated cluster for the first pilot.
