# ADR-2026-08 — Fixed four public IPv4 addresses, private nodes, and connector-first direct media

## Status

**Accepted — 2026-08-07, adopted by the product owner.**

This ADR is the single architecture authority for the Veyviz media plane and its public
address footprint, created under Codex proposal §8.2. It records the decisions taken, the
four-IP invariant, the five media routes, the connector contract version, and the promotion
gates.

It **supersedes the public-node / no-Cloud-NAT "day-one" cluster profile** that
`tools/deploy/render-greenfield-target-profile.mjs` currently both builds and hard-asserts, and it
supersedes the nine documents listed under [Superseded documents](#superseded-documents)
(seven under the automated gate, two maintained by hand).

Source authorities, in precedence order:

1. `docs/platform/multi-tenant-provisioning/delivery/06-media-program-reconciliation.md`
   — the program authority. Where it disagrees with the Codex proposal, it wins.
2. `docs/architecture/proposals/2026-08-07-final-media-architecture-and-packs.codex.md`
   — the adopted proposal (§2 decisions, §3 IP/DNS, §4 routes, §5.3 manifest, §7 telemetry,
   §8.4 enums).

**This ADR authorizes no deployment.** `NOT_READY` stands. Production promotion is
owner-gated and is authorized by no document, including this one
(delivery/06 §B Pack I, §C.6).

---

## Context

### The topology that exists in source today

Every statement in this subsection is source-text evidence from this worktree. None of it is
a reading of the live cloud (see [Not proven](#what-is-not-proven)).

**There is exactly one environment input file.** `deploy/config/environments/veyviz-staging.json`
is the only `.json` under that directory. Production is not generated from an environment
input at all — production **is** the base that staging is generated from
(`tools/deploy/render-greenfield-target-profile.mjs:36-47`, `const BASE = {...}`;
`listEnvironmentInputs` :1163-1167; `processEnvironment` :1169-1190).

|                   | Staging (generated)                                          | Production (the base)                                                                                       |
| ----------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Cluster           | **Zonal**, `cluster_location = "asia-south1-b"`              | **Regional** at `asia-south1` — no `cluster_location` key, so `variables.tf:157-162` default `null` applies |
| Nodes             | `enable_private_nodes = false`                               | key absent → `variables.tf:163-167` default **`true`**                                                      |
| Cloud NAT         | `create_cloud_nat = false`                                   | key absent → `variables.tf:168-173` default **`true`**                                                      |
| Pool `app-e2`     | e2-standard-4, `["asia-south1-b"]`, 1→6                      | e2-standard-4, `["asia-south1-a","asia-south1-b"]`, 1→6                                                     |
| Pool `rollout-e2` | e2-standard-2, **Spot**, 0→1, `NO_SCHEDULE` taint            | e2-standard-2, `["asia-south1-b"]`, **min 1 / max 1**, not Spot, no taint — a permanently warm second node  |
| Edge NEG zones    | `["asia-south1-b"]`                                          | `["asia-south1-a","asia-south1-b"]`                                                                         |
| Machine ingress   | `mode: public-lb`, RTSPS on `ingest-staging.veyviz.com:8555` | no `mode:` key → default `tailscale`, `rtsp://veyviz-product-machine-ingress.tail4507f4.ts.net:8554`        |

Files: `deploy/config/environments/veyviz-staging.json:1-15`,
`deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json` (`enable_private_nodes`
and `create_cloud_nat` are its final two keys, :857-858),
`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`,
`deploy/terraform/envs/prod/variables.tf:157-173`,
`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:1058-1077`,
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:1054-1070`,
`deploy/helm/veyviz-hub/values.yaml:187`.

**Public address inventory — five `google_compute_*address` resources, four external, one
regional:**

| #   | Resource                                                                                                           | Scope                                          | Created today                                                                                    | Names                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1   | `google_compute_address.turn` — `deploy/terraform/modules/tenant-cell/main.tf:556-566`                             | **Regional external**                          | yes, both envs                                                                                   | `veyviz-veyviz-staging-turn-ip` / `veyviz-veyviz-product-turn-ip`     |
| 2   | `google_compute_global_address.browser_admin` — `deploy/terraform/envs/prod/main.tf:1-11`                          | Global external                                | yes, both envs                                                                                   | `veyviz-staging-browser-admin-ip` / `veyviz-product-browser-admin-ip` |
| 3   | `google_compute_global_address.ingest` — `deploy/terraform/modules/global-edge/main.tf:243-250`                    | Global external                                | yes, both envs                                                                                   | `veyviz-staging-ingest-ip` / `veyviz-product-ingest-ip`               |
| 4   | `google_compute_global_address.idp_admin` — `deploy/terraform/modules/idp-admin-iap-edge/main.tf:29-37`            | Global external                                | **no** — `create_idp_admin_global_ip = false` and `create_idp_admin_edge = false` in both tfvars | —                                                                     |
| 5   | `google_compute_global_address.private_service_access` — `deploy/terraform/modules/gke-foundation/main.tf:341-350` | Global **internal**, `purpose = "VPC_PEERING"` | yes                                                                                              | not a public IP                                                       |

Two gaps follow directly and both are load-bearing for this ADR:

- **There is no reserved NAT address.** `google_compute_router_nat.nat`
  (`deploy/terraform/modules/gke-foundation/main.tf:326-339`) sets
  `nat_ip_allocate_option = "AUTO_ONLY"` and declares no `nat_ips`. IP 4 of the four-IP design
  does not exist today even in production, where NAT itself is on by default.
- **There is no reserved regional media address.** The public machine-ingress LoadBalancer
  takes an **ephemeral** regional address: `machineIngress.publicLb.loadBalancerIP` defaults
  to `''` (`deploy/helm/veyviz-hub/values.yaml:232-235`) and neither environment values file
  overrides it (`grep publicLb` → absent in both). Only TURN pins a reserved regional address,
  via the `networking.gke.io/load-balancer-ip-addresses` annotation carried byte-identically
  on both `turn-tcp` and `turn-udp` Services
  (`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:2729` and `:2763`).

**The media plane as it stands:** RTSPS mTLS is terminated by HAProxy inside the machine-ingress
pod, not by MediaMTX — the pinned `bluenviron/mediamtx:1.15.5` has no client-CA or verify key,
so a MediaMTX RTSPS listener would accept any client (`values.yaml:193-197`, restated in the
HAProxy config comment at `templates/machine-ingress-tailscale.yaml:148-151`). HAProxy verifies
with `ca-file .../DEVICE_CA_CERT verify required`
(`templates/machine-ingress-tailscale.yaml:148-155`) and reuses the MQTT server cert/key
(:64-69). coturn is emitted from the generated `templates/runtime-bundle.yaml` gated on the
`live-video` service pack, relay range `49152-50175` enumerated as 1024 individual Service
ports, certs CSI-mounted read-only at `/run/secrets/veyviz/live-video`, container non-root
65534 with `NET_BIND_SERVICE` only.

### The problem

Two costs, both structural, neither fixable by tuning.

**1. Public address consumption scales with node count.** Public GKE nodes each hold an
external IPv4 address, so the address footprint grows with autoscaling. Staging is
address-hungry precisely because it runs the public-node shape
(`enable_private_nodes = false`).

> **CORRECTED 2026-08-11 — the sentence that stood here was wrong, and it was load-bearing.**
> It read: "Regional and global `IN_USE_ADDRESSES` are **separate GCP quotas** and must never
> be summed." Measured in `veyviz-staging`, that is false in both halves. See
> **§ The counting unit** below. The response to running out must still never be an IP quota
> raise on the old topology — that part stands, and it pays for a shape this ADR deletes.

**2. Cloud NAT meters camera media that Google itself prices at zero.** The adopted rationale
is that NAT data processing bills **USD 0.045/GB in both directions**, applied to inbound
camera video whose underlying ingress Google does not charge for. Bulk media through NAT is
therefore a pure invented cost.

Honesty about that figure: **USD 0.045/GB does not appear anywhere in this repository and is
not verified here.** It is the owner-supplied rationale for the decision. The figure that
_is_ recorded in source is the gateway cost, `~$251/month measured`, written twice verbatim
as generator comments (`tools/deploy/render-greenfield-target-profile.mjs:200-205` and
`:953-963`). Per delivery/06 §A.5, the Pack A PR that removes the no-NAT assertion must carry
the **cost counter-measurement**, not merely the new assertion.

The resolution is not "no NAT". It is: private nodes so no node holds an address, one manually
pinned NAT address for small outbound control traffic, and **bulk media routed away from NAT
entirely** onto a dedicated regional media address.

### The scope correction that makes Pack A tractable

Two different functions carry the retired shape, and only one of them throws.

- **The assertion.** `assertDayOneClusterShape` (`render-greenfield-target-profile.mjs:239-267`)
  throws `day-one cluster must use public nodes with no Cloud NAT`. It has **exactly one call
  site**, `:530`, inside `validateGreenfieldTargetProfile` (declared `:439`).
- **The builder.** `dayOneClusterShape` (`:208-234`) is the function that _writes_
  `enable_private_nodes: false` and `create_cloud_nat: false`, spread into the rendered profile at
  `:359` inside `renderGreenfieldTargetProfile` (declared `:320`). `:359` is a call to the
  builder, not to the assertion — an earlier draft of this ADR counted it as a second call site of
  the assertion, which is wrong and would have aimed Pack A at half the problem. Stopping the
  throw while leaving the builder alone still renders a target profile with public nodes and no
  NAT, and nothing objects. Invariant 17 covers both.

**`renderEnvironmentProfile` — the function that produces the staging tfvars, declared `:816` —
calls neither.** The throw guards the
day-one greenfield target profile only, not the checked-in staging or production tfvars. The
staging tfvars would in fact fail that assertion three ways (two pools, not one; `e2-standard-4`
outside `DAY_ONE_MACHINE_TYPES = ['e2-standard-2','e2-highmem-2']` at :206; and the zone check),
and is never run through it.

---

## Decision

### D1 — Four fixed reserved public IPv4 addresses, forever, regardless of node count

| IP       | Scope        | DNS / service                                        | Purpose                                                   | Node-count dependency |
| -------- | ------------ | ---------------------------------------------------- | --------------------------------------------------------- | --------------------- |
| **IP 1** | Global       | `hub.veyviz.com` / `staging.veyviz.com`              | Browser app, mobile APIs, login, normal user/API traffic  | None                  |
| **IP 2** | Global       | `hubingest.veyviz.com` / `ingest-staging.veyviz.com` | Strict HTTPS/mTLS service-client and connector/device API | None                  |
| **IP 3** | **Regional** | The three media DNS names below                      | RTSPS, MQTTS, STUN, TURN/TURNS and TURN relay allocations | None                  |
| **IP 4** | **Regional** | No public product hostname                           | Manual Cloud NAT, small outbound traffic only             | None                  |

```text
1 node  = 4 fixed reserved IPs + 1 provider-managed public GKE endpoint
2 nodes = 4 fixed reserved IPs + 1 provider-managed public GKE endpoint
5 nodes = 4 fixed reserved IPs + 1 provider-managed public GKE endpoint
```

The original four-IP wording was wrong when read as the complete public surface.
`enable_private_endpoint = false` deliberately remains in place because no private/DNS or
Tailscale administration path exists. The GKE control-plane endpoint is therefore public and is
the fifth externally reachable IPv4 role. It is provider-managed rather than one of the four
reserved address resources above. The invariant gate reports both counts and must not call the
whole inventory four.

**Delta on IP 1's name, stated because the two authorities disagree.** Codex §3.1 spells the
production browser host `app.veyviz.com`. The approved production profile in this repository does
not: `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:78,80` set both
`edge_browser_admin_domains` and `edge_hub_domains` to `["hub.veyviz.com"]`, and
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:112,713-715` pin the same name.
Inside `deploy/`, `app.veyviz.com` survives only in `vevyiz-tenants-premium-shared-cost.yaml`, the
retired environment. **This ADR takes `hub.veyviz.com`.**

The co-landing contract's `CONTROL_PLANE_HOSTNAMES` (`libs/contracts/src/media-endpoints-v3.ts`)
now carries **both** names as production, alongside `hubingest.veyviz.com`. That is deliberate and
both entries must stay. Dropping
`hub.veyviz.com` would make a real production connector manifest an _unrecognized_ control-plane
host in `resolveMediaEnvironment`, casting no environment vote at all instead of voting
production — fail-quiet, not fail-closed. Dropping `app.veyviz.com` would stop the guard
recognising the name Codex §3.1 and the retired `vevyiz-tenants` values still use. **Whichever
name a manifest carries, it must resolve to `production` and never to "unknown".**

Steady state is **2 regional + 2 global addresses**. A temporary raise is permitted only if
the cutover migration itself cannot fit, decided with the migration plan and the zero-destroy
proof in hand — never as a precondition (Pack H2).

> **CORRECTED 2026-08-11.** This paragraph used to end "counted against two separate quotas
> that are never summed". That is measurably false, and worse, **the address count is not the
> thing the quota measures at all.** See § The counting unit.

### The counting unit — `IN_USE_ADDRESSES` counts FORWARDING RULES, not addresses

Established by direct measurement in `veyviz-staging` on 2026-08-10/11, in both directions,
after four wrong hypotheses were tested and killed. Recorded here because **every address plan
in this program was written against the wrong unit.**

**The rule.** The project-scope meter `compute.googleapis.com/global_in_use_addresses`
(limit name `IN-USE-ADDRESSES-per-project`) counts **one unit per forwarding rule**, global and
regional alike, on one project-wide meter. It does **not** count addresses.

**The proof, both directions.**

| observation                                                 | rules | meter             |
| ----------------------------------------------------------- | ----- | ----------------- |
| baseline                                                    | 4     | 4                 |
| deleted one regional rule (`turn-udp`)                      | 3     | **3 within 45 s** |
| GKE loadbalancer-controller recreated it on resync (~9 min) | 4     | **4**             |

Corroborating measurements, each one killing a rival explanation:

- **A reserved address costs nothing.** A fifth global address was reserved and held for
  **32 minutes**: the meter never moved. Reserving is gated by `STATIC_ADDRESSES`, a different
  meter, which is accurate.
- **Deleting an idle address costs nothing back.** `veyviz-staging-ingest-ip` was deleted;
  global `STATIC_ADDRESSES` fell 2 -> 1 **inside 60 seconds** — that is the control proving
  these meters are live, not lagged — while `IN_USE_ADDRESSES` sat unmoved at 4.
- **Cloud NAT is free on this meter.** `nat-ip` is attached to a Router, not a forwarding rule,
  and contributes **zero**.
- **The regional meter is inert.** Regional `IN_USE_ADDRESSES` in `asia-south1` reads **0**
  while two regional addresses carry three live rules. It is not the meter that bites; the
  project-scope global one is.
- **Not the control plane.** The GKE public control-plane endpoint was disabled and the meter
  polled for **36 minutes** with no movement. It consumes nothing here.

**The consequence, which is the whole reason this section exists: sharing one IP across
several services saves NOTHING.** `turn-tcp`, `turn-udp` and `machine-ingress-public` all sit
on the single `shared-media-ip`, and they cost **three units, not one**. The fixed-four-IP
design was built on the assumption that collapsing services onto one address collapsed the
quota cost with it. It does not.

**Therefore the finished product has never fitted its limit.** It needs five forwarding rules —
website, ingest, TURN TCP, TURN UDP, machine ingress — against a limit of 4. Staging only ever
appeared to fit because the ingest door was switched off. Any plan that counts _addresses_ to
decide whether the design fits is counting the wrong noun.

**Planning rule from here: count forwarding rules, per protocol, per service. Not addresses.**

### D2 — Private GKE nodes; Cloud NAT retained with one pinned regional address

Node autoscaling consumes **zero** public IPv4 addresses. Cloud NAT stays for small outbound
control traffic, pinned to IP 4 (`nat_ip_allocate_option = "MANUAL_ONLY"` with `nat_ips`).
Bulk camera media and viewer media must not traverse Cloud NAT.

### D3 — Three DNS service names, one shared regional media IP

| DNS name          | Protocol            | Certificate / identity                                              | Diagnostic question it answers                                               |
| ----------------- | ------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `stream-ingest.*` | RTSPS TCP 8555      | HAProxy server cert + Veyviz device client-certificate verification | "Can this connector publish RTSP, and does its device identity validate?"    |
| `mqtt-ingest.*`   | MQTTS TCP 8883      | VerneMQ server cert + device mTLS/ACL identity                      | "Can this connector authenticate to MQTT and use only its permitted topics?" |
| `turn.*`          | STUN / TURN / TURNS | **Publicly trusted** TLS cert + short-lived HMAC credentials        | "Did direct ICE fail, and can this viewer obtain a relay allocation?"        |

Production names: `stream-ingest.veyviz.com`, `mqtt-ingest.veyviz.com`, `turn.veyviz.com`.
Staging names: `stream-ingest-staging.veyviz.com`, `mqtt-ingest-staging.veyviz.com`,
`turn-staging.veyviz.com`. All three A records in an environment point at that environment's
shared media IP.

Separate names cost nothing and buy: per-service certificate failure attribution, independent
rotation, meaningful service names in connector logs, and a future split onto additional IPs
that is a DNS change rather than a connector protocol redesign.

**Never disable hostname verification in normal operation.** Break-glass flags must be
time-limited, logged, and absent from production bundles. Private keys stay in Secret Manager
and are mounted as files through CSI — never copied into ConfigMaps or environment variables.

**Certificates first, then DNS. Neither new name is in any SAN list today.** The served
certificate's SAN set is built at `deploy/terraform/modules/tenant-cell/main.tf:264-272` from
`mqtt_server_additional_dns_names`, which is
`["veyviz-staging-machine-ingress.tail4507f4.ts.net","ingest-staging.veyviz.com"]`
(`deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:146-149`) and
`["veyviz-product-machine-ingress.tail4507f4.ts.net"]`
(`veyviz-product.premium-shared-cost.tfvars.json:139`). `stream-ingest*` and `mqtt-ingest*` appear
in neither. **One certificate covers both new names**: HAProxy's RTSPS listener reuses
`MQTT_SERVER_CERT` on purpose (`deploy/helm/veyviz-hub/values.yaml:205-214`). So a connector that
dials `mqtts://mqtt-ingest-staging.veyviz.com:8883` before the reissue is presented a certificate
with no matching SAN, hostname verification fails, and MQTT **and** RTSP publish drop together —
and the rule above forbids the one recovery an operator would reach for. Ordering is therefore
part of the decision, not an implementation detail: `mqtt_server_additional_dns_names` gains both
new media names **while keeping** the existing tailnet and `ingest-staging.veyviz.com` entries for
the bounded V2 window, the certificate is reissued and rolled out, and only then may DNS or any V3
manifest point at the new hostnames. Invariant 20 asserts it.

### D4 — Viewer media is connector-first WebRTC

Preferred path is the connector talking directly to the mobile or browser peer over ICE host
or server-reflexive candidates. TURN is the **first network fallback for the same
connector↔viewer peer session** — it relays encrypted packets; cloud MediaMTX does not sit in
the middle of a normal modern connector session. Cloud MediaMTX remains a controlled
legacy/compatibility fallback for old connectors and for when the direct connector peer is
unavailable.

`hd_ai` stays connector→authorized-AI-service over Tailscale and is **not** moved to the
public media ingress. A direct AI failure does not silently revert to cloud; an operator
explicitly changes `aiHdDelivery`.

**The viewer not being told the connector's Tailscale AI address is not a control.** That is
information hiding, and this decision hands every viewer a _relay_: an authenticated TURN client
supplies its own peer address in `CreatePermission`/`Send` and never needs to be told anything.
The property that has to hold is **reachability** — a TURN relay allocation must be unable to dial
the tailnet CGNAT range or the cluster's private space at all, whatever address the client names.
It does not hold today: coturn denies only loopback, multicast, `172.16.0.0-172.31.255.255` and
`192.168.0.0-192.168.255.255` (`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1876-1879`),
which leaves `10.0.0.0/8` — this cluster's entire private network, `subnet_cidr 10.50.0.0/20`,
pods `10.52.0.0/16`, services `10.53.0.0/20`
(`deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:789-793`) — and
`100.64.0.0/10` wide open, and the TURN egress NetworkPolicy is `ipBlock cidr: 0.0.0.0/0` for UDP
with no `except` (`runtime-bundle.yaml:11641-11647`). Invariant 21 asserts both layers.

### D5 — The H.265 ladder, demand-driven throughout

Per viewer session, in order:

1. Source **H.265** unmodified when the viewer's actual SDP offers H.265.
2. Source **H.264** unmodified when the source is H.264 and H.264 is offered — never
   re-transcoded.
3. An **H.264 transcode of an H.265 source**, started only when all three hold: source is
   H.265, H.265 is absent from the actual offer, and the device profile allows transcoding
   with resource budget available. Otherwise return a machine-readable
   `codec_unavailable_at_edge` outcome. Released immediately when the viewer session ends and
   when aggregate demand reaches zero; the release must be **reported as succeeded**, not
   assumed.
4. **MQTT JPEG** last, and only when the client actually requests and uses it.

Two sources of codec truth with different authorities: the declared
`playbackCapabilities.videoCodecs` payload drives the **gateway's** selection; the
**connector** reads the actual offered codecs off the viewer SDP and is SDP-authoritative.

The viewer capability payload Pack 0 freezes is these five fields:

```json
{
  "transport": "webrtc",
  "videoCodecs": ["h265", "h264"],
  "adaptiveDecoderFallback": true,
  "hardwareVideoCodecs": ["h265", "h264"],
  "softwareVideoCodecs": ["h264"]
}
```

**Five is the frozen set, not the accepted set — the shipped endpoint takes seven.**
`services/api-gateway/src/api/mobile/mobile-live.controller.ts:46-66` is `.strict()` and also
accepts optional `maxDecodeWidth` and `maxDecodeHeight` (`:62-63`). A request-body validator built
from the five-field list alone is a **narrowing of a live API**, not an additive change:
`{"transport":"webrtc","videoCodecs":["h264"],"adaptiveDecoderFallback":true,"maxDecodeWidth":1920}`
is a 200 today and a 400 under it. Any validator on the request path must accept both extra
fields, and the co-landing contract does: `ViewerCapabilityPayloadSchema`
(`libs/contracts/src/media-endpoints-v3.ts`) carries all **seven** — the five frozen ones plus
optional `maxDecodeWidth` / `maxDecodeHeight` — and `MobileViewerCapabilitiesSchema`
(`libs/contracts/src/mobile-v1-p0.ts`) adds the mobile h264/h265 requirement with `.refine()`,
deliberately **not** `.extend()`, because `.extend()` on a refined schema silently drops the base
`superRefine`. **`ViewerCapabilityPayloadSchema` is the shape a gate must be written against**,
not the five-field JSON above.

**Never hand-write H.265 lines into an SDP string.** Use `setCodecPreferences()` to reorder
only codecs the runtime actually reports. A fabricated `H265` line makes negotiation look
successful and plays a black frame.

Codec choice and route choice are **independent axes**. Either codec may run over direct
WebRTC or over TURN relay. Do not encode one into the other.

SD stays demand-driven: a collapsed, off-screen or hidden camera produces no SD viewer stream.
Fullscreen opens in SD; viewer HD starts only on explicit user selection.

### D6 — Explicit enums replace misleading booleans

```text
machineIngressMode        = public-mtls | tailscale
aiHdDelivery              = direct-tailnet | cloud
viewerMediaMode           = connector-first | cloud-only
turnFallbackEnabled       : boolean
legacyCloudFallbackEnabled: boolean
```

**Four of these five keys do not exist in `deploy/`, `services/`, `apps/` or `tools/` today.**
`turnFallbackEnabled`, `legacyCloudFallbackEnabled` and `viewerMediaMode` return zero hits across
all four trees; `machineIngressMode` exists only under a different spelling and a different value
set (`machineIngress.mode: public-lb | tailscale`, below). **`aiHdDelivery` is the exception — it
is live and widespread**, typed in the five places listed below and persisted by the
runtime-config authority as `CameraAiHdDelivery`; see the rename hazard below. The switch that actually removes TURN is `WEBRTC_P2P_ONLY`, pinned
`'false'` at
`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1736`,
`templates/runtime-bundle-cost-cell.yaml:1778` and
`deploy/k8s/base/live-video/signaling/workload.yaml:39`, and read at
`services/signaling/src/index.ts:1052`, where `true` omits every TURN server from the served ICE
configuration. A gate written for `turnFallbackEnabled: false` searches for a key that is nowhere,
reports green, and `WEBRTC_P2P_ONLY: 'true'` still takes video from every viewer that cannot
advertise a direct candidate — which by [Consequences](#consequences) is every viewer today. Either
`turnFallbackEnabled` becomes the single source that renders `WEBRTC_P2P_ONLY`, or the invariant
names `WEBRTC_P2P_ONLY` as the field it governs. It may not name neither. See invariant 11 for the
static form of the rule.

**Two rename hazards. Neither is a documentation variant, and each fails open somewhere.**

`aiHdDelivery` is spelled two ways in the proposal (`direct` at §4.7, `direct-tailnet | cloud`
at §8.4). **This ADR freezes `direct-tailnet | cloud`** — and records that `direct` is a **live
wire value**, typed `'cloud' | 'direct'` at `services/api-gateway/src/api/cameras/cameras.controller.ts:112`,
`cameras.service.ts:134`, `common/runtime-config-stream-policy.ts:18`,
`libs/shared/src/types.ts:147` and `services/mqtt-bridge/src/stream-policy-payload.ts:5`.

**The write path fails closed in two places; the read path fails open.** Both writers reject an
unknown value: `services/mqtt-bridge/src/stream-policy-payload.ts:11-15` throws
`invalid aiHdDelivery`, and the runtime-config authority throws
`runtime_config_aiHdDelivery_invalid` in `assertAiHdDirectFeedInput`
(`services/runtime-config-controller/src/authority-store.ts:903-911`, called at `:557`). So a
`direct-tailnet` value cannot be _stored_ through either owner — it is refused loudly, which is
the correct behaviour and the reason a partial rename surfaces as a broken save rather than as a
silent downgrade. **The danger is the read side**, which fails **open** on the exact guarantee D4
makes that a direct AI failure never silently reverts to cloud:
`services/api-gateway/src/api/live/live.service.ts:287` is
`if (policy?.streamPolicy?.aiHdDelivery !== 'direct') return undefined;`, so a stored
`'direct-tailnet'` yields no direct feed, no error and no log, and the caller falls back to cloud.
`apps/web/lib/camera-stream-policy.ts:155-156` parses anything but `'cloud'|'direct'` to
`undefined` and `:213` then coerces `readback.aiHdDelivery ?? 'cloud'`. And `:190` attaches
`aiHdAllowedClients` — the list of who may receive the direct HD feed — only when
`directFeed?.delivery === 'direct'`, so the browser _builds_ a `'direct-tailnet'` PATCH body with
the delivery mode set and the allow-list omitted. Today that body is refused by the authority
above rather than stored, so this is a save that breaks rather than an allow-list that vanishes —
but the condition is keyed on the literal and moves the moment the writer's value set does.
**Adopting `direct-tailnet` is therefore a versioned migration**: readers
accept both spellings, writers emit one, the `DirectFeedAuthorization` union
(`camera-stream-policy.ts:33-39`, where `delivery: 'direct'` is the discriminant carrying
`clients`) and the `:190` attachment condition move in the same change. Until that lands, `direct`
is what the wire means.

`machineIngressMode`'s live literal is **`public-lb`**, not `public-mtls` — see invariant 10 for
the five places it is pinned. The rename is not a values-file edit, and it fails open if the
comparison sites move one at a time, because the chart compares `$mode` **asymmetrically**:
`deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml:5-6` allowlists
`(list "tailscale" "public-lb")`, the security guard at `:26` is `if eq $mode "public-lb"`, but the
public LoadBalancer renders from the **`else`** of `eq $mode "tailscale"` (`:334`, `:381-404`) and
`:55` is `ne $mode "tailscale"`. Widen the allowlist to accept `public-mtls` without moving `:26`
and a bundle with `machineIngress.mode=public-mtls`, `rtsps.enabled=false` and
`tailscale.enabled=true` renders a public LoadBalancer with **no RTSPS client-certificate
verification and no port allowlist** — while `:5` passes, the existing test still pins the literal
`public-lb` (`tools/deploy/machine-ingress-mode.test.mjs:62,67,75`) and stays green, and invariant 10
passes because `public-mtls` is by then a declared value. `public-mtls` also already means
something else here: `connectivityMode` in
`deploy/k8s/base/connectivity/modes/public-mtls/connectivity-mode.yaml:4-18`. **Keep `public-lb`
unless the rename is taken as one atomic change** that rewrites every negated comparison as a
positive allowlist and ships a test rendering each declared mode with `rtsps.enabled=false` and
asserting a hard fail for every one.

### D7 — The cost cell target

Steady-state production cost cell **< USD 200/month at the currently measured workload**, with
a public IPv4 count that does not increase when nodes scale. The production cost cell stays
**single-zone**; multi-zone / high-availability is a separately priced enterprise profile.
Staging and production use the same network topology — differences are names, credentials,
sizing, tenant data and promotion state, not routes.

### D8 — Never-log list

TURN password · RTSP publish/read ticket password · private key or PEM body · full SDP ·
camera RTSP credentials · raw customer LAN addresses beyond approved redacted diagnostics.
The telemetry schema must make these **unrepresentable**, not merely undocumented.

---

## The five media routes

Codex §8.2 requires this ADR to carry "the five media routes". Three different cardinalities
are in play and conflating them has already caused confusion, so all three are stated here.

**The five media routes are proposal §4.3–§4.7.** Two of them carry no viewer session at all:

| #   | Route                                                                                                            | Carries a viewer session? |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------- |
| R1  | §4.3 Direct connector→viewer WebRTC (ICE host or server-reflexive)                                               | yes                       |
| R2  | §4.4 TURN relay of the **same** connector↔viewer peer session                                                   | yes                       |
| R3  | §4.5 Legacy cloud viewer fallback: RTSPS mTLS edge → HAProxy → MediaMTX / live-transcoder → WHEP + TURN → viewer | yes                       |
| R4  | §4.6 Connector→cloud ingest: RTSPS publish + MQTTS control/state/JPEG                                            | no                        |
| R5  | §4.7 AI HD: connector→authorized AI service over Tailscale                                                       | no                        |

**Four viewer routes** exist (R1, R2, R3, plus on-demand MQTT JPEG), and the **viewer route
telemetry vocabulary has seven values**:

```text
direct-host  direct-srflx  turn-udp  turn-tcp  turn-tls  legacy-cloud  mqtt-jpeg
```

mapping `direct-host|direct-srflx → R1`, `turn-udp|turn-tcp|turn-tls → R2`,
`legacy-cloud → R3`, and `mqtt-jpeg →` a fourth viewer route that §4 never defines.

**A second, deliberately disjoint axis exists and must never be merged into the first.** AI HD
carries its own observed-path enum, Codex §7.2:

```text
direct  derp  peer-relay
```

Distinguish `aiHdDelivery` (configuration — `direct-tailnet | cloud`, changed by an operator) from
`aiHdRoute` (observation — which of the three transports the tailnet session actually used). The
co-landing contract keeps the two axes mutually unassignable with compile-time brand proofs
(`AI_HD_ROUTES` and `MediaRouteBrandProofs` in `libs/contracts/src/media-endpoints-v3.ts`) and
carries them under separate keys in `MediaRouteObservationSchema`. A producer that emits one flat
`route` field and writes `'direct'` into it for an AI HD session is rejected, by design.

**Correction to an earlier draft of this ADR: the seven values now DO exist in source.** They are
declared as `VIEWER_MEDIA_ROUTES` in `libs/contracts/src/media-endpoints-v3.ts`, branded through
`ViewerMediaRouteSchema`, and referenced from `libs/contracts/src/mobile-v1-p0.ts` — both Pack 0
deliverables landing in the same change as this ADR. Before that commit no source declared them,
which is what the earlier text described. **What is still true, and is the load-bearing half: no
producer emits any of them.** What runs instead is not the same thing:

- **Client-side observation, four values, terminating in `console.warn`.**
  `apps/mobile/src/services/mobileWhepRouteTelemetry.ts:14` defines
  `'host' | 'srflx' | 'relay' | 'unknown'`, classified at :45-50; the only production caller is
  `mobileWhepSessionRuntime.ts:498-500`, which logs it. No server endpoint receives it.
- **A hardcoded route assertion on the cloud path.**
  `services/api-gateway/src/api/mobile/mobile-live.service.ts:399-411` passes `route: 'relay'`
  as a fact, correctly — `tools/deploy/validate-helm-runtime-chart.mjs:1524-1532` pins
  MediaMTX's `webrtcLocalUDPAddress`/`webrtcLocalTCPAddress` blank, so cloud MediaMTX can never
  offer a host candidate. `resolveViewerLease` is never fed a route measured from a live
  session.
- **Two decision points and three unshared ICE builders.** `buildIceServers` is implemented
  three separate times — `services/signaling/src/index.ts:1041-1058`,
  `services/api-gateway/.../mobile-live.service.ts:1011-1023`, and
  `apps/web/lib/live/ice-servers.ts:17-35`. The latter two emit byte-identical URL sets and
  **neither emits a `turns:` URI**. The client-side chooser
  (`apps/mobile/src/services/mobileLivePathSelection.ts:15-24`) has exactly two outcomes,
  `'connector' | 'cloud'`.

### Route-vocabulary items this ADR does NOT resolve

These are Pack 0 obligations. Naming them here prevents the gaps being inherited silently.

1. `mqtt-jpeg` has **no route definition** — transport, terminator, and whether it is a WebRTC
   session at all are unspecified.
2. `turn-udp` / `turn-tcp` / `turn-tls` are **undefined as to which leg** the suffix names:
   client-to-TURN-server transport, or the relayed allocation.
3. `legacy-cloud` and `turn-*` **physically overlap** — the legacy path's own diagram ends in
   "WHEP + TURN", so a legacy-cloud session's viewer leg _is_ a TURN relay. A flat
   single-valued field cannot record both, and the TURN-relayed-bytes cost line depends on
   the distinction.
4. There is **no `unknown` / `unreported` member**, and this ADR resolves that rather than
   deferring it, because invariant 13 depends on the answer. **The seven values are the
   vocabulary of a _measured_ route. An unmeasured session emits no `viewerRoute` at all, and
   that absence is itself the recorded outcome — never a value, and never a direct one.** The
   only shipped classifier already agrees:
   `apps/mobile/src/services/mobileWhepRouteTelemetry.ts:14` carries a fourth kind, `unknown`,
   returned whenever no succeeded candidate pair exists and whenever either candidate type is
   unreadable (`:38`, `:42`), and its own comment (`:6-7`) says
   `unknown` "must never be collapsed into a direct answer". **Residual mismatch, named so it is
   not discovered later:** `MediaRouteObservationSchema` makes `viewerRoute` _required_, so a
   producer with no measurement cannot emit an observation record at all. Pack G must either make
   that key optional or add an eighth member; invariant 13 is the gate that catches whichever is
   skipped. The one outcome this ADR forbids is a producer dropping the record silently.
5. The fallback-reason enum **now exists** — `MEDIA_FALLBACK_REASONS` in
   `libs/contracts/src/media-endpoints-v3.ts`, twelve members, landing in this same change. Two
   residual gaps: eleven of the twelve are **derived from Codex prose rather than written in it**
   and are owner-renameable until a producer ships, and `codec_unavailable_at_edge` — the one
   literal the doc does write — still conflates profile-disallowed with
   resource-budget-exhausted. Splitting it is a contract change, so it happens before a producer
   emits either, not after.
6. The §7.1 per-session record has **no session id and no start timestamp**, yet Pack G
   requires exactly-once accounting. It also has no approved-label allowlist, while `camera id`
   and `connector id` are per-tenant unbounded and a cardinality bound is a required test.

---

## Connector contract version

**Manifest V3.** Version the connector/hub contract explicitly rather than inferring endpoints.

```json
{
  "manifestVersion": 3,
  "tenantId": "kgf-studio",
  "deviceId": "connector-01",
  "controlPlane": {
    "bootstrapUrl": "https://app-or-bootstrap-host/...",
    "publishTicketUrl": "https://hubingest-or-ingest-staging/...",
    "rotateCertificateUrl": "https://hubingest-or-ingest-staging/...",
    "signalingUrl": "wss://app-or-staging/signaling"
  },
  "cloudMedia": {
    "rtspPublishUrl": "rtsps://stream-ingest-staging.veyviz.com:8555",
    "mqttUrl": "mqtts://mqtt-ingest-staging.veyviz.com:8883"
  },
  "viewerIce": {
    "stunUrls": ["stun:turn-staging.veyviz.com:3478"],
    "turnCredentialEndpoint": "https://staging.veyviz.com/..."
  },
  "aiHd": {
    "delivery": "direct-tailnet",
    "tailnetDomain": "tail...ts.net"
  }
}
```

Compatibility rules:

- V2 packages remain accepted during a **bounded** migration period.
- A V3 connector **refuses to guess** media endpoints from the app hostname.
- A V3 connector reports the manifest version **and the active route** in
  `runtime-status.json` and in MQTT state — not only in the session telemetry record.
- The V3 **build fails** when RTSPS/MQTTS endpoint hostnames are missing or belong to the
  wrong environment.
- **Production packages must never contain staging DNS names, and staging packages must never
  contain production media names.**
- A connector that does not yet support direct viewer WebRTC advertises
  `viewerDirectWebRtc=false` and uses the cloud fallback. It must not pretend to be
  direct-ready.
- Windows packaging must either consume the same connector core or implement the same V3
  contract, route state machine, ticket validation, codec policy and telemetry with parity
  tests. Promotion is blocked until Linux and Windows packaging each declare which
  capabilities they support.

---

## Invariants a test can check

Each is phrased so a gate can assert it. Several are **not true of source today**; those are
marked, and closing them is the work, not a defect in the invariant.

1. **Zero node external IPv4 addresses.** Every environment tfvars resolves
   `enable_private_nodes` to `true` (explicitly or by the `variables.tf:163-167` default).
   _Not true of staging today: `enable_private_nodes = false`._
2. **Exactly two regional external and two global external reserved addresses per
   environment.** Counted as two separate totals. A gate that sums them is itself a defect.
   _Not true today: one reserved regional (`veyviz-veyviz-staging-turn-ip` /
   `veyviz-veyviz-product-turn-ip`) plus one ephemeral regional (the machine-ingress public LB),
   and no NAT address at all._
3. **Cloud NAT is manually pinned.** `google_compute_router_nat.nat` uses
   `nat_ip_allocate_option = "MANUAL_ONLY"` with a `nat_ips` reference to a reserved regional
   address. _Not true today: `AUTO_ONLY`, no `nat_ips`
   (`modules/gke-foundation/main.tf:326-339`)._
4. **One shared media address, pinned by one mechanism.** Assert the mechanism, not the value:
   `machine-ingress-public` must carry `loadBalancerClass: networking.gke.io/l4-regional-external`
   and the **same** `networking.gke.io/load-balancer-ip-addresses` annotation value as `turn-tcp`
   and `turn-udp`, and `machineIngress.publicLb.loadBalancerIP` must be gone. _Not true today, and
   the earlier phrasing of this invariant was not assertable at all: the two Services pin by
   different mechanisms carrying different value types. `turn-tcp`/`turn-udp` pass an address
   **name** (`veyviz-veyviz-staging-turn-ip`) through that annotation under
   `loadBalancerClass: networking.gke.io/l4-regional-external`
   (`templates/runtime-bundle.yaml:2729`, `:2739`, `:2763`), while `machine-ingress-public` has no
   `loadBalancerClass` at all and pins by `spec.loadBalancerIP`, an IP **literal**
   (`templates/machine-ingress-tailscale.yaml:400-405`); `machineIngress.publicLb.loadBalancerIP`
   is `''` in `values.yaml:234` and unset in both environment values files. A name string and an IP
   string can never compare equal, so a gate written to the old wording could only be written to
   always pass. The differing `loadBalancerClass` is also the concrete reason the collapse may be
   impossible — see [Consequences](#consequences)._
5. **The three media DNS names resolve to that one address**, per environment, and to nothing
   else.
6. **No cross-environment media endpoint.** Phrased over the **resolved** endpoint set of a
   rendered bundle and a built connector package, not over source text: every hostname is
   case-folded and stripped of a trailing root dot before comparison (DNS is case-insensitive and
   `TURN-STAGING.veyviz.com.` resolves to staging while defeating a literal substring test), and
   **every numeric media address in a rendered environment bundle must equal that environment's
   own reserved regional address**. _Not true today, twice over. (a) Staging violates the hostname
   half at source: `deploy/terraform/modules/tenant-cell/main.tf:852,855` hardcode
   `turn.veyviz.com` as both SAN and `common_name` in the shared module with no environment
   conditional, so the staging cell issues a TURN certificate bearing the production media name.
   The CN/SAN must become environment-derived in the same pack that adopts this invariant — it is a
   certificate change, not a text change. (b) The address half is why the text-only form is not
   enough: the runtime carries IP literals, not hostnames (invariant 9), `values.yaml:1176,1180`
   ship `34.14.194.77` as chart defaults, and both environment files carry
   `TERRAFORM_OUTPUT_REQUIRED` placeholders substituted at deploy time
   (`veyviz-staging-...yaml:723-725`, `veyviz-product-...yaml:718-720`). Render production against
   staging outputs, or leave the default un-overridden, and the production bundle carries a foreign
   TURN address while no forbidden hostname string is present anywhere._
7. **Manifest version.** Every newly built connector package declares `manifestVersion: 3`,
   and the build fails on a missing or wrong-environment RTSPS/MQTTS hostname.
8. **No third-party STUN.** No runtime configuration references a STUN server outside our own
   coturn. _Not true today: `deploy/helm/veyviz-hub/values.yaml:1175`
   `stun-uris-overlay: stun:stun.l.google.com:19302`, overridden by neither environment and
   consumed by signaling via `ICE_STUNS` (`runtime-bundle.yaml:1710` →
   `services/signaling/src/index.ts:1042`). `apps/web` removed it from its own credential route
   and the chart default was never changed._
9. **TURN is publicly trusted and reachable by name.** The `turn.*` certificate chains to a
   public root, and a `turns:` URI is present in the served ICE configuration. _Inverted
   today: the TURN cert is issued by the **private** live-video device CA with
   `common_name = "turn.veyviz.com"` (`modules/tenant-cell/main.tf:848-869`), and
   `tools/deploy/validate-helm-runtime-chart.mjs:1631-1635` actively **forbids**
   `turn.veyviz.com` in runtime TURN URLs while requiring a raw-IP `turn:` URI at :1626-1630.
   That prohibition is lifted only together with authoritative DNS and a public certificate,
   and is replaced by this assertion — never simply deleted._
10. **Enums, not booleans.** No configuration key expresses `machineIngressMode`,
    `aiHdDelivery` or `viewerMediaMode` as a boolean; each accepts only its declared values and
    fails closed on anything else. _Not true today: the chart literal is `public-lb`, not
    `public-mtls`, pinned in five places —
    `templates/machine-ingress-tailscale.yaml:5-6` fails rendering on any mode outside
    `(list "tailscale" "public-lb")`, `tools/deploy/machine-ingress-mode.test.mjs:75` asserts that
    exact message, `tools/deploy/machine-ingress-profile.test.mjs:31` asserts
    `helm.machineIngress.mode === 'public-lb'`, `tools/deploy/render-greenfield-target-profile.mjs:1061`
    emits it, and `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:1059` carries it.
    Meanwhile `MachineIngressModeSchema` in the co-landing contract already throws on `public-lb`.
    A gate written to this invariant and run today therefore rejects the live value, and setting
    `mode: public-mtls` in the values file makes `helm template` fail closed and blocks the staging
    deploy. **The rename lands atomically or not at all** — template allowlist, both tests, the
    generator, and the rendered values through the bundle renderer (invariant 15), in one change,
    with every negated comparison (`ne $mode "tailscale"` at `:55`, the `else` at `:381`) rewritten
    as a positive allowlist. Never a values-only edit. See D6 for why a partial move fails open._
11. **TURN-removal guard, phrased as a config-time rule.** `viewerMediaMode: connector-first`
    requires at least one of `turnFallbackEnabled` / `legacyCloudFallbackEnabled` to be true,
    evaluated **against the resolved configuration after defaults** so that an absent or null key
    is refused rather than silently decided by a consumer default. _The earlier phrasing — "refused
    when the active viewer peer cannot advertise a direct candidate" — was filed under invariants a
    test can check but is a runtime property of a live session, so no build gate could evaluate it
    and an implementer would substitute something else; the co-landing
    `MediaPolicyConfigSchema.superRefine` already substituted exactly the static rule above. The
    peer-capability condition moves to the M3 hardware gate, where it can be observed._ **The field
    this invariant governs does not exist yet.** `turnFallbackEnabled` is nowhere in `deploy/`,
    `services/`, `apps/` or `tools/`; `WEBRTC_P2P_ONLY` is the live switch (D6). A gate that greps
    for `turnFallbackEnabled: false` reports green on a bundle carrying
    `WEBRTC_P2P_ONLY: 'true'` — which removes TURN from every served ICE configuration. Until one
    renders the other, this invariant must be asserted over **both** names.
12. **Never-log fields are unrepresentable** — both halves, because either alone is a hole.
    (a) In the telemetry schema, asserted against the schema rather than sampled log lines.
    (b) **At the call sites**, because the schema is not the sink that leaks: the only media
    telemetry that runs today never touches a schema at all —
    `apps/mobile/src/services/mobileWhepSessionRuntime.ts:498-500` is a hand-built `console.warn`
    template string. Appending `local=${pair.localCandidateAddress}` to it, or
    `console.warn(JSON.stringify(offerSdp))` beside it, ships items 4 and 6 of the D8 list while
    half (a) passes by construction. So: a gate over the media-path source forbidding template
    interpolation or `JSON.stringify` of SDP, ICE candidate addresses, tickets and credentials into
    any log call — or the media path logs only through a typed emitter whose parameter type **is**
    the telemetry schema.
13. **Exactly-once session telemetry.** Every completed viewer session emits one record
    carrying a stable session id and a start timestamp; an absent record never counts as a
    direct-route success; metric label cardinality stays inside a declared allowlist.
14. **Transcode-lease accounting closes.** For every `h264TranscodeLeaseCreated` there is a
    `h264TranscodeLeaseReleasedSuccessfully`, and a leak alert fires when it does not.
15. **Chart byte parity.** Any change to the machine-ingress or TURN overlays goes through the
    bundle renderer with `byteDelta 0`; no hand-edit of a generated template.
16. **Supersession discipline.** No deployment plan refers to an older architecture as active
    without the word `SUPERSEDED`.
17. **Neither the day-one assertion nor the day-one builder still produces the retired shape.**
    Both, or the change is cosmetic. `assertDayOneClusterShape`
    (`render-greenfield-target-profile.mjs:239-267`) must stop throwing
    `day-one cluster must use public nodes with no Cloud NAT`, **and** the builder
    `dayOneClusterShape` (`:208-234`) must emit `enable_private_nodes: true` and
    `create_cloud_nat: true`. Stopping only the throw leaves the rendered target profile with
    public nodes and no NAT — invariant 1 stays false for that artifact and nothing objects any
    more. The mutation test covers the **builder's** output, not only the assertion.
18. **Single-zone cost cell.** The cost-cell profile declares exactly one zone across cluster
    location, node-pool `node_locations` and `edge_backend_neg_zones`. _Not true of production
    today: regional cluster, `app-e2` across `["asia-south1-a","asia-south1-b"]`, and
    `edge_backend_neg_zones = ["asia-south1-a","asia-south1-b"]`. Whether production adopts
    single-zone or takes a named exception is an **owner decision that this ADR does not
    settle**._
19. **Staging and production share one topology shape.** The two rendered tfvars differ only in
    names, credentials, sizing, tenant data and promotion state. _Not true today: zonal vs
    regional, public vs private nodes, NAT off vs on, Spot vs warm second pool,
    `public-lb` vs `tailscale` machine ingress._
20. **New media hostnames are in the certificate before they are in DNS.**
    `mqtt_server_additional_dns_names` contains both `stream-ingest*` and `mqtt-ingest*` for the
    environment **and** retains the existing tailnet and `ingest-staging.veyviz.com` entries for
    the bounded V2 window, and the certificate carrying them has been reissued and rolled out,
    before any DNS record or V3 manifest names them. _Not true today: neither new name is in
    either environment's list (`veyviz-staging...tfvars.json:146-149`,
    `veyviz-product...tfvars.json:139`), and one certificate covers both protocols because HAProxy
    RTSPS reuses `MQTT_SERVER_CERT` (`values.yaml:205-214`) — so a premature cutover drops MQTT and
    RTSP publish together, on every installed connector, with no permitted recovery (D3)._
21. **A TURN relay allocation cannot reach private space.** Asserted against the **rendered**
    bundle, in both layers, because either alone is bypassable: coturn's denied-peer-ip set covers
    `10.0.0.0/8`, `169.254.0.0/16` and `100.64.0.0/10` in addition to loopback, multicast,
    `172.16.0.0/12` and `192.168.0.0/16`; and the TURN egress NetworkPolicy carries a matching
    `ipBlock.except`. _Not true today: coturn denies only loopback, multicast and the 172.16/192.168
    ranges (`templates/runtime-bundle.yaml:1876-1879`) and the egress policy is a bare
    `ipBlock cidr: 0.0.0.0/0` for UDP (`:11641-11647`). This cluster's private network is
    `10.50.0.0/20` + pods `10.52.0.0/16` + services `10.53.0.0/20`, none of which is denied, and
    `100.64.0.0/10` is the tailnet range D4 depends on. An authenticated viewer holding a
    legitimate short-lived HMAC credential can therefore `CreatePermission`/`Send` toward
    `10.53.0.10:53` or any pod IP and relay UDP into the cluster. The exact `except` list is
    already written in this same bundle for another workload —
    `forensics-processor-egress-placeholder` at `:11136-11145` — so this is a copy, not a design._
22. **Every rendered `type: LoadBalancer` Service is accounted for.** Assert over the rendered
    manifest, not over Terraform address resources and not by service name: each one must declare
    either `loadBalancerClass: tailscale`, or an internal-LB annotation, or a pin naming one of the
    two reserved regional addresses. No exemption for being a "media" Service.

    _Invariants 2 and 4 count the wrong artifact on their own: invariant 2 counts Terraform
    address resources and invariant 4 covers media Services, but what makes GCP allocate a public
    regional IPv4 is a rendered `type: LoadBalancer` Service carrying neither a
    `loadBalancerClass` nor an internal-LB annotation. That is exactly how
    `machine-ingress-tailnet` (`templates/machine-ingress-tailscale.yaml:366-368`) and
    `redis-publisher-gateway-tailnet` (`templates/redis-publisher-gateway.yaml:59-61`) stay off a
    public address today. Add one non-media `type: LoadBalancer` Service with neither and a fifth
    ephemeral public IPv4 appears while invariants 1, 2, 3 and 4 all report green._

---

## Consequences

Stated as costs, not as benefits.

**Single-zone is a real availability tradeoff, and the owner must accept it explicitly.** A
zonal outage in `asia-south1-b` takes the cost cell down. There is no multi-zone fallback in
this profile by design; HA is a separately priced enterprise profile. Owner acceptance of this
tradeoff is itself a Pack I gate item (delivery/06 §E).

**A zonal cluster's location is immutable, so any future zone move is a destroy-and-recreate of
the cluster.** That is cheap only while the cluster holds no data. It has already happened once
on this program — the 2026-08-04 move from `asia-south1-a` to `-b` came back as 4 replacements
plus 1 create, and it collided with `prevent_destroy` on the MongoDB data disk. Choose the zone
deliberately; treat a later change as a migration, not a config edit.

**TURN is the only public media path and runs as one replica.** It is not a NAT fallback of
last resort — under D4 it carries every viewer session that direct ICE cannot establish, and
today it carries 100% of live video. One coturn pod is a single point of failure for viewing.
Its relay range is 1024 UDP ports enumerated as 1024 individual Service ports on a shared
regional address; that Service object is large and slow to reconcile, and it is generated —
`templates/runtime-bundle.yaml` and its cost-cell twin, never hand-edited.

**No phone and no connector have ever exchanged a direct packet.** Connector-first viewer
WebRTC — the decision this ADR is mostly about — is **unproven in the field**. Every test to
date drives a fake socket. The measurement work that was done ran entirely against `127.0.0.1`
candidates: no NAT was traversed, the ARM64 binary was never executed on ARM hardware, and
whether a Raspberry Pi 3B+ can encrypt and serve WebRTC at all is unquantified. Two
server-side items are known to stop a real handset today: signalling refuses a websocket
upgrade carrying no `Origin` header and React Native sends none, and the signalling URL must
resolve to `/signaling/events` through the ingress. **No claim about relay cost savings is
admissible until M3 passes on real hardware.**

**Route telemetry cannot answer the direct-vs-relay question yet.** The only classifier is
client-side and ends in `console.warn`; `apps/mobile` has no logger or telemetry sink, so in a
release build on a customer's phone nothing collects it. Until Pack G lands, "how often does
direct actually work" is unanswerable from the field, which means the cost model behind D7 is
a forecast and not a measurement.

**Collapsing machine-ingress and TURN onto one regional address is unproven, and there is a named
reason it might fail.** `machine-ingress-public` (TCP 8555/8883) and `turn-tcp` (TCP 3478/5349) do
not overlap on ports, and `turn-tcp`/`turn-udp` already share one address through the
`networking.gke.io/load-balancer-ip-addresses` annotation. That three GKE L4 regional external
Services can share one reserved address has **not been demonstrated**. The specific thing M2 has
to prove is the **mechanism mismatch**: `turn-tcp`/`turn-udp` run under
`loadBalancerClass: networking.gke.io/l4-regional-external` and pin by address _name_, while
`machine-ingress-public` declares no `loadBalancerClass` at all and pins by `spec.loadBalancerIP`,
an IP _literal_. Those are two different GKE L4 implementations, and two implementations may not be
able to share one forwarding-rule address — which is the failure mode to test first, before any
plan depends on the collapse. If it cannot be done, the four-IP count is wrong and this ADR needs
revision rather than a quiet fifth address.

**Private nodes change the build and pull path.** Every image pull, package fetch and outbound
call from a node goes through Cloud NAT once nodes are private. NAT is sized for "small
outbound traffic only"; anything that accidentally routes bulk media through it reintroduces
exactly the cost this decision removes. Invariant 3 pins the address; nothing yet pins the
volume.

**Three DNS names and a public TURN certificate are owner-only work at Hostinger**, and they
happen at cutover, not before — the cutover is what emits the shared media IP. Certificates
cannot issue until the records exist. This has already blocked the program once.

**The staging deploy on the current public-node topology must not be finished.** Pack A deletes
that shape; deploying it and then migrating off it is paid twice, and it is what makes staging
address-hungry in the first place (delivery/06 §C.1).

---

## Promotion gates

| Gate   | Requirement                                                                                                                                                                                              |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1** | Contract freeze merged — media endpoint schema, viewer capability payload, route and fallback-reason enums, manifest V3, this ADR, SUPERSEDED banners. Blocks wave 1.                                    |
| **M2** | Cutover complete with the **four-IP invariant proven**: zero node external IPs, 2 regional + 2 global reserved addresses, three media DNS names on one regional address. Proven by capture, not by plan. |
| **M3** | **Direct viewer WebRTC end-to-end on real hardware** — a real phone against a real Pi and a real AMD64 connector, H.265 and H.264 both, plus a forced TURN fallback.                                     |
| **M4** | **Seven-day staging cost forecast ≤ USD 200/month** at the current workload. Above that, promotion requires a named exception identifying the remaining cost driver.                                     |

M2, M3 and M4 join the G8 certification record.

**Production promotion is owner-gated and is authorized by no document, including this one.**
The target remains a certified staging cell. **`NOT_READY` stands until the owner lifts it.**

### What is not proven

- **Whether production is currently running with private nodes and a Cloud NAT.** The source
  encoding says yes by variable default (`variables.tf:163-173`), because the production tfvars
  omits both keys. No `terraform show`, plan artifact or `gcloud` output was consulted. This
  ADR states the **source encoding**, not the live fact.
- **Whether the checked-in staging artifacts match what the generator would produce today.**
  `deploy:profile:render --check` was not run for this ADR; the generated files were read as
  committed.
- Everything under [Consequences](#consequences) marked unproven, in particular connector-first
  viewer WebRTC (M3) and the shared-media-address collapse (M2).

---

## Superseded documents

Add a `SUPERSEDED` banner and a pointer to this ADR at the top of each. **Do not delete them** —
they are historical evidence and must stay readable, just impossible to mistake for current
authority.

**Far more than the three documents an earlier draft of this ADR named.** Two different mechanisms
decide the set, and only one of them is automated, so both are written down.

**Automated — the `docs/superpowers/plans` and `docs/superpowers/specs` trees.**
`tools/architecture/check-superseded-architecture-plans.mjs` is the authority for this half and it
is **content-driven, not a filename list**: any scoped `*.md` containing a retired-architecture
marker must open with a banner naming this ADR. That is the right design — a hardcoded list of
filenames passes forever the moment somebody writes one more stale plan — so treat the roster below
as the set at the time of writing, and the gate as the thing that keeps it honest:

- `docs/superpowers/plans/2026-08-04-app-direct-video-path.md`
- `docs/superpowers/plans/2026-08-04-connector-direct-webrtc.md`
- `docs/superpowers/plans/2026-07-29-c-infra-plan.md`
- `docs/superpowers/plans/2026-07-29-spec-review-findings.md`
- `docs/superpowers/specs/2026-08-02-video-path-direct-vs-relay-findings.md`
- `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md`
- `docs/superpowers/specs/2026-07-29-sd-on-demand-design.md` — _in part_

**Manual, and therefore enumerated here because nothing else records it — the
`docs/product-readiness` tree.** That tree is **deliberately out of the gate's scope**: it holds
live operator runbooks that are corrected in place when an architecture changes, not retired, and
banner-ing one retires the only runbook an operator has. Its banners are maintained by hand:

- `docs/product-readiness/new-gcp-account-buildout-and-site-cutover-runbook.md` — _in part_
- `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md` — _in part_

Every banner is dated **2026-08-08**, the day the banners were applied; this ADR's Status line is
dated 2026-08-07, the day the owner accepted it. The one-day gap is two events, not a discrepancy.

And, catching whatever is written next:

- Any cost plan that declares public nodes with no Cloud NAT to be the permanent final
  architecture — including the two generator comments at
  `tools/deploy/render-greenfield-target-profile.mjs:200-205` and `:953-959`, which describe
  the day-one shape as a deliberate choice and must be rewritten, not merely left in place, when
  Pack A lands.

Also retracted, restated here so it is not re-derived: **"the operator realm is the cell's
primary realm" is wrong.** `tenant-realm-overlay` is `kgf-studio` in both staging and production
values; no `veyviz-staging` or `veyviz-product` Keycloak realm exists. `PlatformRealmGuard`
stays fail-closed with `PLATFORM_OPERATOR_REALM` unset, and `GET /api/platform/tenants` must not
ship enabled to any environment (delivery/06 §C.1).
