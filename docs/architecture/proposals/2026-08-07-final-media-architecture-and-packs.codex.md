# Veyviz Final Low-Cost Media Architecture and Parallel Engineering Execution Packs

**Status:** Proposed canonical architecture for staging implementation and later production promotion  
**Date:** 2026-08-07  
**Hub repository:** `accumenbridge/veyviz-mobile-app-v1`, integration branch `codex/product-readiness-integration`  
**Linux connector repository:** `accumenbridge/connector_linux_bundle`, implementation base `sd_on_demand`  
**Windows connector repository:** `accumenbridge/connector_windows_bundle`, implementation base to be reconciled with `codex/windows-connector-hardening`  
**Primary product objective:** retain the full Veyviz feature set while reducing the steady-state production cost cell to **less than USD 200/month at the currently measured workload**, with a fixed public IPv4 count that does not increase when GKE nodes scale.

---

## 1. The H.265 SDP question — exact answer

### 1.1 Who writes the SDP offer?

The **browser or native WebRTC runtime writes the actual SDP offer**. Examples are Chromium/WebRTC, WebKit, or the `react-native-webrtc` native library. Our application code creates an `RTCPeerConnection`, adds a receive-only video transceiver, optionally sets codec preferences, and calls `createOffer()`. The WebRTC runtime then generates the SDP based on codecs that the runtime can actually receive at that moment.

Veyviz must **not manually insert fake H.265 lines into an SDP string**. If the underlying WebRTC runtime cannot receive H.265, inventing `H265` in SDP can make negotiation appear successful while playback produces a black frame or decode failure.

Veyviz controls four legitimate parts:

1. Whether to create a video transceiver and call `createOffer()`.
2. Whether to inspect the generated SDP for `H265`/`HEVC`.
3. Whether to use `setCodecPreferences()` to reorder only codecs the runtime reports as supported.
4. Which stream the connector should prepare: original H.265, on-demand H.264, or JPEG fallback.

### 1.2 What exists now?

| Area | Current state | Evidence in source | Final verdict |
|---|---|---|---|
| Web H.265 capability probe | Implemented | `apps/web/components/live/sd-playback-surface.tsx` creates a real offer and checks for `H265|HEVC` | **Usable today for web codec choice** |
| Mobile H.265 capability probe | Implemented as a standalone module | `apps/mobile/src/redesign-v2/live/codecCapability.ts` | **Not enough by itself** |
| API/server codec-selection logic | Implemented | `services/api-gateway/src/api/mobile/mobile-live.service.ts` accepts `playbackCapabilities.videoCodecs` and selects H.265 or H.264 | **Server side ready** |
| Mobile request sends playback capabilities | Missing | `apps/mobile/src/services/veyvizPorts.ts` sends camera identity and quality, but not `playbackCapabilities` | **Must be implemented** |
| Connector viewer WebRTC listener | Missing on `sd_on_demand` | `DirectFeedRelayConfig` currently renders `webrtc: no` | **Must be implemented** |
| Connector WebRTC session revocation | Missing | `stream_auth.py` lists/kicks RTSP sessions only | **Must be implemented before enabling direct WebRTC** |
| Real end-to-end H.265 connector-to-phone proof | Not demonstrated | Existing mobile connector-session source explicitly says no real connector has yet served a WebRTC packet | **Not production-ready** |

### 1.3 Required final behavior

```text
Viewer runtime creates a real WebRTC offer
                │
                ├── SDP includes H.265/HEVC
                │      └── connector serves original H.265 without transcoding
                │
                └── SDP does not include H.265
                       ├── connector can transcode safely
                       │      └── start H.264 only for the active viewer lease
                       └── connector cannot transcode
                              └── use on-demand MQTT JPEG fallback for SD
                                  or an explicitly approved cloud fallback
```

The codec decision and the network-route decision remain independent. Either H.265 or H.264 can use direct WebRTC or TURN relay.

---

## 2. Final architectural decisions

These decisions are the implementation authority. Older plans that conflict with them are superseded.

1. **Public mTLS media ingress is the primary connector-to-cloud path.** Camera SD/viewer-HD cloud fallback uses RTSPS; MQTT control/state/JPEG uses MQTTS.
2. **`hd_ai` remains connector-to-authorized-AI-service over Tailscale.** It is not moved to the public cloud media ingress. Direct failure does not silently revert to cloud; an operator must explicitly change `aiHdDelivery`.
3. **Viewer media is connector-first WebRTC.** The preferred media path is connector directly to mobile/browser by ICE host or server-reflexive candidates.
4. **TURN is the first network fallback for the same connector-to-viewer peer session.** TURN relays encrypted packets; cloud MediaMTX does not need to sit in the middle of a normal modern connector session.
5. **Cloud MediaMTX remains a controlled legacy/compatibility fallback**, mainly while old connectors are still deployed or when the direct connector peer is unavailable.
6. **SD remains demand-driven.** A collapsed/off-screen/hidden camera produces no SD viewer stream. The connector starts SD only when a trustworthy demand signal exists.
7. **H.264 remains demand-driven.** It is started only when the active viewer cannot receive the source H.265 and the connector profile allows transcoding.
8. **MQTT JPEG remains the last SD fallback and is also demand-driven.** It must not become a continuous fleet-wide stream.
9. **Fullscreen opens in SD.** Viewer HD starts only when the user explicitly selects HD, matching current product behavior.
10. **Three separate DNS service names point to one shared regional media IP:**
    - `stream-ingest.veyviz.com`
    - `mqtt-ingest.veyviz.com`
    - `turn.veyviz.com`
11. **Staging uses equivalent separate names:**
    - `stream-ingest-staging.veyviz.com`
    - `mqtt-ingest-staging.veyviz.com`
    - `turn-staging.veyviz.com`
12. **Private GKE nodes are restored.** Node autoscaling must consume zero public IPv4 addresses.
13. **Cloud NAT stays, with one manually pinned regional IP, for small outbound traffic only.** Bulk camera media and viewer media must not traverse Cloud NAT.
14. **The production cost cell stays single-zone.** Multi-zone/high-availability is a separately priced enterprise profile.
15. **Staging and production use the same network topology.** Differences are names, credentials, sizing, tenant data and promotion state—not fundamental routes.
16. **One canonical architecture decision record and generated deployment evidence replace hand-maintained contradictory status narratives.**

---

## 3. Final public IP and DNS design

### 3.1 Fixed four public IPv4 addresses

| IP | Scope | DNS/service | Purpose | Node-count dependency |
|---|---|---|---|---|
| **IP 1** | Global | `app.veyviz.com` / `staging.veyviz.com` | Browser app, mobile APIs, login, normal user/API traffic | None |
| **IP 2** | Global | `hubingest.veyviz.com` / `ingest-staging.veyviz.com` | Strict HTTPS/mTLS service-client and connector/device API | None |
| **IP 3** | Regional | Three media DNS names | RTSPS, MQTTS, STUN, TURN/TURNS and TURN relay allocations | None |
| **IP 4** | Regional | No public product hostname required | Manual Cloud NAT for small outbound traffic | None |

```text
1 node  = 4 public IPs
2 nodes = 4 public IPs
5 nodes = 4 public IPs
```

### 3.2 Why separate DNS names on the same IP

The three services remain operationally distinct even though they share one IP:

| DNS name | Protocol | Certificate/identity purpose | Main diagnostic question |
|---|---|---|---|
| `stream-ingest.*` | RTSPS TCP 8555 | HAProxy server certificate + Veyviz device client-certificate verification | “Can this connector publish RTSP and does its device identity validate?” |
| `mqtt-ingest.*` | MQTTS TCP 8883 | VerneMQ server certificate + device mTLS/ACL identity | “Can this connector authenticate to MQTT and use only its permitted topics?” |
| `turn.*` | STUN/TURN/TURNS | Publicly trusted TURN TLS certificate + short-lived HMAC credentials | “Did direct ICE fail, and can this viewer obtain a relay allocation?” |

Benefits:

- certificate failures identify the exact service;
- each certificate rotates independently;
- connector logs show a meaningful service name instead of one generic `media` hostname;
- a future separation onto additional IPs requires only DNS changes, not a connector protocol redesign;
- customer firewall policies can document service intent clearly.

All three production A records point to the same shared media IP. All three staging A records point to the staging shared media IP.

### 3.3 Certificate rules

- **TURN/TURNS:** use a publicly trusted certificate because browser and mobile WebRTC stacks must trust it without installing a private root.
- **RTSPS and MQTTS:** use certificates with the exact service DNS SAN. They may chain to the Veyviz device trust bundle if every connector package carries that CA and performs hostname validation.
- **Never disable hostname verification in normal operation.** Break-glass flags must be time-limited, logged and unavailable in production bundles.
- Keep private keys in Secret Manager and mount them as files through CSI. Do not copy PEM values into ConfigMaps or environment variables.

---

## 4. Complete architecture

### 4.1 Downloadable drawing

- `veyviz_final_architecture.svg` — zoomable full architecture
- `veyviz_viewer_stream_state_machine.svg` — exact per-camera viewer decision flow
- `veyviz_parallel_execution_packs.svg` — engineering workstreams and merge order

### 4.2 Control plane

The control plane carries no continuous video:

```text
Viewer logs in
    ↓
App/API Gateway resolves tenant and camera permission
    ↓
Hub issues a short-lived connector-view ticket and signaling-room authorization
    ↓
Signaling introduces only the authorized viewer and the connector that owns the camera
    ↓
Offer, answer and ICE candidates are exchanged
```

Security requirements:

- permission `camera.streams.read` is checked against the real IAM authority;
- tenant, agent and camera identities must agree at every step;
- signaling tickets are short-lived and never placed in URLs or proxy logs;
- the connector validates the session ticket locally;
- revocation or ticket expiry causes the connector to kick the live WebRTC session;
- the viewer never receives the connector’s Tailscale AI address.

### 4.3 Preferred viewer media path: direct connector-to-viewer

```text
Connector WebRTC endpoint  ═══════════════  Viewer WebRTC endpoint
             host candidate or server-reflexive candidate
```

GCP carries only small authentication/signaling messages. Video bytes do not enter GCP and do not leave GCP.

Same-LAN case:

```text
Phone on customer Wi-Fi ← local LAN → connector
```

Remote direct case:

```text
Phone on mobile/remote internet ← NAT traversal → connector
```

### 4.4 First fallback: TURN relay without cloud MediaMTX

```text
Connector WebRTC peer → coturn allocation → viewer WebRTC peer
```

The two actual WebRTC peers remain the connector and viewer. coturn only forwards encrypted packets when direct ICE cannot establish a route.

This is different from the old path:

```text
Old: connector → cloud MediaMTX → coturn → viewer
New normal fallback: connector → coturn → viewer
```

The new path avoids the additional cloud MediaMTX hop and avoids continuously republishing a viewer stream into GCP when the connector can participate directly.

### 4.5 Legacy cloud viewer fallback

Retain this during migration:

```text
Old connector or unavailable connector peer
      ↓
RTSPS public mTLS media edge
      ↓
HAProxy
      ↓
MediaMTX / live-transcoder when required
      ↓
WHEP + TURN
      ↓
viewer
```

This fallback must be measured and explicitly identified in telemetry. It must not silently become the route for every modern connector.

### 4.6 Primary connector-to-cloud media path

```text
Connector
  ├── RTSPS 8555 → stream-ingest.* → HAProxy mTLS verify → MediaMTX 8554
  └── MQTTS 8883 → mqtt-ingest.* → HAProxy TCP path → VerneMQ mTLS/ACL
```

Use this path for:

- legacy/cloud SD publishing when required;
- viewer-HD cloud fallback when required;
- MQTT camera state, heartbeat and control;
- on-demand MQTT JPEG fallback;
- connector bootstrap/publish-ticket references that require the cloud media endpoint.

Do not use Tailscale as the primary route for bulk cloud-bound SD/MQTT traffic after the public mTLS path is proven.

### 4.7 AI HD path — deliberately remains Tailscale

```text
Connector tailnet-only AI listener
      ═════ Tailscale ═════
Registered AI service client
```

Rules:

- `aiHdDelivery=direct` means no cloud `hd_ai` sink is published;
- path remains tenant-qualified;
- source is `sourceOnDemand` so HD exists only while an authorized AI client reads;
- allowed peers are derived from registered service-client authorization, not hand-entered arbitrary IPs;
- Tailscale ACL/tag rules remain defense in depth;
- direct Tailscale path is continuously checked with `tailscale ping`/status;
- a sustained DERP route for `hd_ai` is an operational warning because continuous video through DERP is not the intended steady state;
- there is no automatic fallback to cloud; an operator deliberately switches delivery mode after reviewing the failure.

### 4.8 AI results path

AI results are not live-video ingress:

```text
AI service
   ↓ HTTPS + service-client mTLS
hubingest.veyviz.com / ingest-staging.veyviz.com
   ↓
API Gateway / IAM / alerts / LPR / analytics / forensics callbacks
```

`hubingest` remains separate from RTSPS/MQTTS media ingress.

### 4.9 On-demand SD and lazy loading

A camera produces SD viewer media only when the aggregate demand is greater than zero.

Demand sources:

- visible web/mobile camera card;
- fullscreen SD viewer;
- active **direct connector WebRTC session** registered in signaling and reported by the connector;
- active compatibility H.264 lease;
- active MQTT JPEG fallback viewer.

The direct connector session itself is an authoritative local hold on the camera source. The Hub demand aggregate must also see that session so it does not issue a contradictory stop policy while the connector is serving a direct viewer. Add `directViewerSessions` to route/state telemetry or ensure the signaling viewer-session store records connector-peer sessions in the same tenant/camera index used by `sd-demand.ts`.

No demand:

- stop connector SD source/publisher;
- stop H.264 transcode;
- stop MQTT JPEG frame generation;
- close direct WebRTC peer/session;
- release TURN allocation;
- preserve only small heartbeat/state/control traffic.

Failure rule:

- a trustworthy zero may stop a stream;
- an unknown/partial demand result must fail safe and keep the stream running temporarily rather than create a false dark tile.

### 4.10 Fullscreen and HD behavior

```text
Open fullscreen → SD
Tap HD → temporary viewer-HD lease
Leave fullscreen or choose SD → release viewer-HD lease
```

Do not automatically switch to HD merely because the viewer opened fullscreen.

---

## 5. Connector architecture changes

The connector must be updated in the same delivery wave as the hub. Hub-only changes would strand deployed connectors on old endpoints and old route assumptions.

### 5.1 Two separate direct-feed surfaces

Do not overload one tailnet-only listener with two different trust models.

#### Surface A — AI HD tailnet listener

Existing direction, retained and hardened:

- binds only to the Tailscale CGNAT address;
- serves `hd_ai` RTSP paths only;
- verifies hub-signed read tickets;
- allow-lists registered AI service clients;
- source-on-demand;
- reports direct/DERP route health;
- no viewer/mobile/browser access.

#### Surface B — viewer WebRTC endpoint

New surface:

- participates as the WebRTC peer for authorized viewers;
- gathers host candidates from explicitly allowed LAN/physical interfaces;
- gathers server-reflexive candidates from `turn.*:3478` STUN;
- accepts TURN credentials for relay fallback;
- never exposes an unauthenticated HTTP/WHEP control endpoint to the internet;
- receives offers/candidates over the authenticated Veyviz signaling channel;
- validates the hub-signed session claim before media starts;
- supports session expiry/revocation and MediaMTX WebRTC-session kicking;
- keeps camera credentials in private generated configuration files.

### 5.2 Codec preparation inside the connector

For each viewer session:

1. Read the camera source codec known from connector probing.
2. Read the actual codecs offered by the viewer SDP.
3. When source is H.265 and H.265 is offered, serve source H.265.
4. When source is H.265 and H.265 is absent:
   - start connector H.264 transcode only when the device profile allows it and resource budget is available;
   - otherwise return a machine-readable `codec_unavailable_at_edge` outcome.
5. When source is H.264 and H.264 is offered, serve source H.264.
6. Do not transcode H.264 again unnecessarily.
7. When the direct viewer session ends, immediately release its transcode lease.
8. JPEG fallback starts only when the client actually requests/uses that fallback.

### 5.3 Connector endpoint manifest V3

Version the connector/hub contract. A proposed shape:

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

- V2 packages remain accepted during a bounded migration period.
- V3 connector refuses to guess media endpoints from the app hostname.
- V3 connector reports the manifest version and active route in `runtime-status.json` and MQTT state.
- V3 build fails if RTSPS/MQTTS endpoint hostnames are missing or use the wrong environment.
- Production packages must never contain staging DNS names, and staging packages must never contain production media names.

### 5.4 Windows connector parity

The Linux `sd_on_demand` branch cannot become the only correct implementation. The Windows bundle must either:

- consume the same shared connector core/library; or
- implement the same V3 contract, route state machine, ticket validation, codec policy and telemetry with parity tests.

Promotion is blocked until Linux and Windows packaging declare which capabilities they support. A connector that does not yet support direct viewer WebRTC may advertise `viewerDirectWebRtc=false` and use the cloud fallback; it must not pretend to be direct-ready.

---

## 6. Hub and infrastructure changes

### 6.1 Replace the public-node day-one profile

Remove the hard assertion that a low-cost environment must use public nodes and no Cloud NAT. Replace it with an explicit profile:

```text
networkProfile = fixed-four-ip-private-cost-cell
```

Profile properties:

- zonal Standard GKE cluster;
- private nodes;
- one baseline app node pool;
- autoscaling/surge capacity that remains private;
- one manually allocated Cloud NAT IP;
- public media ingress through shared regional media IP;
- no node external IPs;
- final public IPv4 count asserted at four.

### 6.2 Cloud NAT

Change from automatic address allocation to one manual reserved address:

```text
nat_ip_allocate_option = MANUAL_ONLY
nat_ips = [reserved cost-cell NAT IP]
```

NAT carries only:

- external webhooks and vendor APIs;
- email/notification providers when enabled;
- package/antivirus updates not using Google private access;
- Tailscale coordination/admin traffic;
- other small explicit outbound dependencies.

NAT must not carry:

- connector RTSP publishing;
- connector MQTT/JPEG data;
- connector-to-viewer direct/relayed media;
- connector-to-AI `hd_ai` if the AI peer is reached through the intended tailnet path.

Alerts:

- `nat_allocation_failed == true`;
- NAT bytes/day exceed the agreed housekeeping envelope;
- any single workload suddenly becomes the dominant NAT source.

### 6.3 Shared regional media IP

Preferred implementation:

- reserve one regional static media address;
- machine-ingress Service uses TCP 8555/8883;
- coturn Service/forwarding rules use TCP/UDP 3478/5349 and the relay range;
- each backend remains independent;
- all forwarding rules use the same media IP and unique protocol/port combinations.

Important implementation decision:

- If the staging GKE version supports the current generally available mixed-protocol/L3 Service behavior, use it where it simplifies TURN exposure.
- Otherwise keep separate TCP and UDP Services/forwarding rules coordinated on the same static IP.
- Do not create one Kubernetes Service with one selector for HAProxy and coturn; they are separate workloads and must retain separate backends.
- Validate the actual GCP forwarding rule for the entire TURN relay range. Listing only the first and last port as Kubernetes Service ports is not proof that the range is open.

### 6.4 Internal routing

- HAProxy → `mediamtx.<namespace>.svc.cluster.local:8554`.
- HAProxy → `vernemq.<namespace>.svc.cluster.local:8883`.
- Hub MediaMTX, if it needs TURN for legacy WHEP, should reach coturn by the **internal Kubernetes Service**, not by hairpinning to the public TURN IP.
- Browser/mobile and connectors receive the public `turn.*` address.

### 6.5 HAProxy

HAProxy remains required for the public RTSPS design because it terminates TLS and enforces client-certificate verification before forwarding plain internal RTSP to MediaMTX.

Keep:

- `verify required` against Veyviz device CA;
- TLS 1.2+;
- no public plain RTSP 8554;
- connection/timeouts appropriate for long RTSP publishing;
- two replicas when the node/cost profile can support them;
- PodDisruptionBudget and anti-affinity;
- NetworkPolicy allowing only HAProxy to reach MediaMTX publish port and VerneMQ MQTTS port.

### 6.6 coturn

Expose:

- STUN/TURN UDP 3478;
- TURN TCP 3478;
- TURNS TCP 5349;
- DTLS/UDP 5349 when client support is retained;
- configured relay UDP range.

Keep:

- short-lived HMAC TURN credentials;
- public TLS certificate for `turn.*`;
- realm per environment;
- telemetry per allocation;
- explicit relay-session duration policy only where product policy requires it;
- `NET_BIND_SERVICE` capability needed by the current coturn image.

---

## 7. Telemetry and cost controls

A route change is not complete until the selected route is observable.

### 7.1 Per viewer session

Record:

- environment, tenant, camera and connector IDs;
- client surface: web/mobile;
- quality: SD/HD;
- source codec and selected codec;
- `direct-host`, `direct-srflx`, `turn-udp`, `turn-tcp`, `turn-tls`, `legacy-cloud`, or `mqtt-jpeg`;
- time to first frame;
- session duration;
- bytes sent and received;
- fallback reason;
- connector bundle/manifest version;
- whether an H.264 transcode lease was created;
- whether that lease was released successfully.

Never log:

- TURN password;
- RTSP publish/read ticket password;
- private key or PEM body;
- full SDP;
- camera RTSP credentials;
- raw customer LAN addresses beyond approved redacted diagnostics.

### 7.2 Per AI HD path

Record:

- direct/DERP/peer-relay path;
- sourceOnDemand reader count;
- bitrate;
- last successful authorized read;
- denied peer count;
- cloud `hd_ai` sink active/inactive;
- explicit operator mode change.

### 7.3 Infrastructure cost guardrails

- Daily NAT bytes and cost.
- Media load-balancer processed bytes.
- TURN relayed bytes and camera-hours.
- Direct-view percentage by platform.
- Legacy cloud fallback percentage.
- H.264 transcode minutes by connector profile.
- MQTT JPEG frame count/bytes.
- GKE node-hours and peak reserved CPU/memory.
- Cost forecast alerts at USD 160, 185 and 200 for the production Cost Cell.

Release budget gate:

- A seven-day representative staging/canary extrapolation must forecast **≤ USD 200/month** for the current workload before production promotion.
- If it forecasts above USD 200, promotion requires a named exception identifying the remaining cost driver.

---

## 8. Stale process and stale design removal

### 8.1 Supersede contradictory plans

Add a `SUPERSEDED` banner and a pointer to the new ADR at the top of:

- `docs/superpowers/plans/2026-08-04-app-direct-video-path.md`
- `docs/superpowers/plans/2026-08-04-connector-direct-webrtc.md`
- `docs/superpowers/specs/2026-08-02-video-path-direct-vs-relay-findings.md`
- any cost plan that declares public nodes/no NAT to be the permanent final architecture.

Do not silently delete historical evidence. Preserve it as history but make it impossible to mistake for current authority.

### 8.2 Create one architecture authority

Create:

```text
docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md
```

It contains the decisions in this document, the four-IP invariant, the five media routes, the connector contract version and the promotion gates.

Add a repository test that fails when a deployment plan refers to an older architecture as active without the word `SUPERSEDED`.

### 8.3 Replace hand-maintained live status

The very long `context/CURRENT_TASK.md` history has repeatedly become stale and has already contained corrected and contradictory conclusions. Replace it with:

- a short pointer to the canonical ADR;
- the current source commit;
- a generated deployment-state artifact URI;
- the latest successful/failed phase IDs;
- no manually copied architectural narrative.

Create a read-only command such as:

```text
node tools/deploy/capture-environment-state.mjs --environment veyviz-staging
```

Generated output includes:

- cluster/node-pool state;
- node external-IP presence;
- public addresses and forwarding rules;
- Helm release/revision state;
- pod health and Pending reasons;
- Mongo auth/network-policy phase;
- certificates and DNS readiness;
- Terraform drift summary;
- connector canary versions and routes.

The artifact is timestamped and never edited by hand.

### 8.4 Remove misleading names and booleans

- Rename `machine-ingress-tailscale.yaml` to `machine-ingress.yaml` because it already supports both Tailscale and public mTLS modes.
- Replace `publicMachineIngress: true/false` with an explicit enum:

```text
machineIngressMode = public-mtls | tailscale
```

- Keep AI HD routing separate:

```text
aiHdDelivery = direct-tailnet | cloud
```

- Replace or permanently disable the misleading `WEBRTC_P2P_ONLY` switch. Use explicit viewer policy:

```text
viewerMediaMode = connector-first | cloud-only
turnFallbackEnabled = true
legacyCloudFallbackEnabled = true | false
```

A build gate must refuse configurations where TURN is removed while the active viewer peer cannot advertise a direct candidate.

### 8.5 Generated configuration authority

- Source settings live only in environment descriptors and Terraform outputs.
- Generated tfvars/Helm values are never hand-edited.
- Plan and approved apply remain back-to-back against the same source/configuration hashes.
- Connector packages are generated from the same environment endpoint contract that generates Hub runtime settings.

---

# 9. Parallel engineering execution packs

## Pack 0 — Architecture authority and contract freeze

**Owner:** architecture/integration lead  
**Hub branch:** `arch/fixed-four-ip-media-contract-v3`  
**Connector branches:** read-only until contract merge  
**Duration:** 1 working day  
**Blocks:** Packs A–G

### Owned files

- New `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`
- New `libs/contracts/src/media-endpoints-v3.ts`
- `libs/contracts/src/index.ts`
- `libs/contracts/src/mobile-v1-p0.ts` where request/response schemas require extension
- Superseded-plan headers only
- Contract tests

### Work

1. Commit the final route vocabulary and endpoint schema.
2. Define connector manifest V3 and backward-compatibility window.
3. Define viewer capability payload:

```json
{
  "transport": "webrtc",
  "videoCodecs": ["h265", "h264"],
  "adaptiveDecoderFallback": true,
  "hardwareVideoCodecs": ["h265", "h264"],
  "softwareVideoCodecs": ["h264"]
}
```

4. Define route telemetry enum and fallback reason enum.
5. Define AI HD route independently from viewer route.
6. Mark old plans superseded.
7. Publish a file-ownership matrix for parallel packs.

### Tests

- contract schema round-trip;
- V2 connector accepted during migration;
- V3 rejects missing media endpoints;
- staging/prod hostname cross-contamination rejected;
- viewer route and AI route cannot overwrite each other.

### Done criteria

- all pack owners sign the schema;
- no unresolved endpoint/field naming question;
- ADR merged before parallel implementation begins.

### Must not change

- live cluster;
- connector runtime;
- production configuration.

---

## Pack A — Fixed four-IP infrastructure

**Owner:** GCP/Terraform engineer  
**Hub branch:** `infra/fixed-four-ip-private-cost-cell`  
**Duration:** 3–4 working days  
**Depends on:** Pack 0

### Owned files

- `deploy/terraform/modules/gke-foundation/main.tf`
- `deploy/terraform/modules/gke-foundation/variables.tf`
- `deploy/terraform/envs/prod/variables.tf`
- Terraform outputs for media/NAT addresses and endpoint names
- `tools/deploy/render-greenfield-target-profile.mjs`
- `tools/deploy/render-greenfield-target-profile.test.mjs`
- `deploy/config/environments/veyviz-staging.json`
- generated staging tfvars only through generator
- new public-IP invariant validator and tests

### Work

1. Introduce `networkProfile=fixed-four-ip-private-cost-cell`.
2. Remove the assertion that cost-cell nodes must be public.
3. Reserve one named regional shared media IP.
4. Reserve one named regional NAT IP.
5. Configure Cloud NAT manual-only with that NAT IP.
6. Configure app node pool as private.
7. Keep the cluster zonal in `asia-south1-b` for staging.
8. Maintain one baseline pool and an optional private surge/spot pool with minimum zero.
9. Export exact media IP name/address and NAT IP name/address to the Helm runtime contract.
10. Add alert resources for `nat_allocation_failed` and abnormal NAT bytes.
11. Add validation that no GKE node has an external IP after migration.
12. Add validation that final external IPv4 consumers equal exactly four named roles.

### Tests

- `terraform fmt -check`
- `terraform validate`
- environment rendering check
- plan fixture: no public node address
- plan fixture: exactly one manual NAT IP
- plan fixture: one shared media IP
- validator rejects `AUTO_ONLY` NAT
- validator rejects node pools without private-node configuration
- validator rejects a fifth product IP.

### Deliverables

- reviewed Terraform plan for staging;
- zero-destroy proof for retained data resources, or an explicit migration list;
- private node migration procedure.

### Must not change

- Helm media Services;
- app/mobile code;
- connector code.

---

## Pack B — Shared media edge, DNS and certificates

**Owner:** Kubernetes/network engineer  
**Hub branch:** `media/shared-mtls-turn-edge`  
**Duration:** 4–5 working days  
**Depends on:** Pack 0; consumes Pack A outputs

### Owned files

- Rename `deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml` → `machine-ingress.yaml`
- `deploy/helm/veyviz-hub/values.yaml`
- staging/product Helm values
- `deploy/k8s/base/live-video/turn/workload.yaml`
- `deploy/k8s/overlays/env/cost-cell/turn-edge-loadbalancer.yaml`
- `deploy/k8s/overlays/env/prod/turn-edge-loadbalancer.yaml`
- NetworkPolicies for HAProxy, MediaMTX, VerneMQ and coturn
- `tools/deploy/generate-terraform-helm-runtime-values.mjs`
- `tools/deploy/validate-helm-runtime-chart.mjs`
- Helm/runtime tests

### Work

1. Bind public machine ingress and TURN to Pack A’s shared media IP.
2. Keep HAProxy and coturn as separate workloads/backends.
3. Expose RTSPS 8555 only with client-cert verification.
4. Expose MQTTS 8883 with VerneMQ certificate enforcement.
5. Expose TURN/TURNS and the actual relay range.
6. Prove the GCP forwarding rule covers the whole relay range—not just endpoint numbers.
7. Use separate DNS names and separate certificate Secrets.
8. Split public TURN URL from internal MediaMTX-to-coturn URL.
9. Ensure plain public RTSP 8554 is impossible.
10. Set connection limits, timeouts and health probes.
11. Keep at least one coturn replica in Cost Cell; support two in HA profile.
12. Create certificate-expiry alerts and one canary for each service name.

### Tests

- Helm render;
- all chart/runtime suites;
- public port allow-list test;
- invalid/missing RTSPS client cert denied;
- invalid/missing MQTTS client cert denied;
- correct device cert accepted;
- TURN UDP, TCP and TLS allocation tests;
- relay port test using a real allocation;
- DNS SAN/hostname verification tests;
- no secret values in rendered manifests.

### Done criteria

- one media IP appears on all intended forwarding rules;
- three DNS names resolve to that IP;
- three independent TLS checks pass;
- plain 8554 remains unreachable externally.

### Must not change

- AI HD direct-tailnet policy;
- mobile/web route logic;
- connector implementation.

---

## Pack C — Connector endpoint contract, public mTLS primary and AI HD preservation

**Owner:** connector platform engineer  
**Linux branch:** `feature/manifest-v3-public-media-ai-tailnet` from `sd_on_demand`  
**Windows branch:** `feature/manifest-v3-public-media-ai-tailnet` from reconciled hardening base  
**Duration:** 4–5 working days  
**Depends on:** Pack 0

### Owned files — Linux

- `src/connector_enterprise/config.py`
- `src/connector_enterprise/embedded_provisioning.py`
- endpoint/identity manager modules
- `src/connector_enterprise/media_topology.py`
- MQTT/RTSP publisher configuration
- `build.py`
- bundle templates, sample `server.env`, install/validate scripts
- connector contract tests and packaging tests

### Work

1. Add manifest V3 parser and validation.
2. Configure cloud RTSP publish base from `stream-ingest.*:8555`.
3. Configure MQTT URI from `mqtt-ingest.*:8883`.
4. Enforce mTLS and hostname verification.
5. Remove any inference that MQTT/RTSP cloud endpoints must be tailnet names.
6. Preserve Tailscale installation and identity for `hd_ai` and administration.
7. Preserve `ai_hd_delivery=direct` behavior: cloud sink disabled, tailnet source-on-demand enabled.
8. Report:
   - manifest version;
   - cloud media endpoint names;
   - AI route mode;
   - Tailscale direct/DERP state;
   - connector capabilities.
9. Add an explicit `viewerDirectWebRtc` capability flag, initially false until Pack D merges.
10. Build Linux AMD64/ARM64 and Windows packages from the same endpoint contract.

### Tests

- manifest V2 compatibility;
- manifest V3 required fields;
- environment hostname isolation;
- RTSPS mTLS canary against staging;
- MQTTS mTLS and topic ACL canary;
- `aiHdDelivery=direct` disables cloud `hd_ai` sink;
- AI client reads tailnet `hd_ai`;
- no silent cloud fallback on Tailscale failure;
- package contains no raw private key or bootstrap token;
- `python -m unittest discover -s tests`;
- `python3 build.py` and package validation on AMD64/ARM64.

### Done criteria

- one canary connector publishes MQTT and a cloud fallback SD path through the public mTLS edge;
- the same connector serves AI HD only over Tailscale;
- hub inventory shows both routes distinctly.

### Must not change

- viewer WebRTC implementation; owned by Pack D;
- Hub Terraform/Helm files.

---

## Pack D — Connector direct viewer WebRTC and codec ladder

**Owner:** connector media engineer  
**Linux branch:** `feature/connector-direct-viewer-webrtc` from Pack C integration point  
**Windows branch:** equivalent parity branch  
**Duration:** 5–7 working days  
**Depends on:** Pack 0 and Pack C contract

### Owned files — Linux

- `src/connector_enterprise/local_relay.py`
- `src/connector_enterprise/stream_auth.py`
- new viewer WebRTC/signaling agent module
- session orchestration and resource-budget modules
- codec probing/transcode lease modules
- runtime status/state reporting
- direct-viewer tests

### Work

1. Keep current tailnet `DirectFeedRelayConfig` dedicated to AI HD.
2. Add a separate viewer WebRTC configuration, not bound only to Tailscale CGNAT.
3. Explicitly allow safe LAN/physical candidate interfaces and reject wildcard exposure of management/control endpoints.
4. Join the authorized connector signaling room.
5. Receive viewer offer/candidates and return answer/candidates.
6. Validate hub-signed tenant/camera/viewer ticket before media starts.
7. Extend session enforcer to list/kick MediaMTX WebRTC sessions.
8. Enforce ticket expiry, permission revocation and control-plane staleness.
9. Parse actual offered codecs from SDP.
10. Serve H.265 source when offered.
11. Start H.264 transcode only when required and within device profile limits.
12. Return explicit fallback reason when edge transcode is unavailable.
13. Use STUN and TURN credentials supplied by the Hub contract.
14. Stop media/transcode immediately when demand ends.
15. Report ICE selected route and codec without logging secrets/full SDP.
16. Implement capability advertisement per hardware profile.

### Tests

- no unauthenticated WebRTC session;
- wrong tenant/camera denied;
- expired ticket denied and active session kicked;
- control-plane stale fails closed;
- H.265 offered → no transcode;
- H.265 absent → H.264 lease created;
- insufficient Pi profile → explicit JPEG/cloud fallback outcome;
- direct LAN ICE test;
- remote server-reflexive ICE test;
- forced TURN UDP/TCP/TLS tests;
- session teardown releases camera pull and transcode;
- real Raspberry Pi and AMD64 hardware canary.

### Done criteria

- a real phone receives a real camera stream directly from a real connector;
- route telemetry reports host/srflx;
- forced firewall test reports TURN fallback;
- H.265 and H.264 cases both render;
- revoked session stops receiving frames.

### Must not change

- AI HD tailnet listener semantics;
- public cloud machine-ingress configuration.

---

## Pack E — Mobile H.265 capability wiring and connector-first playback

**Owner:** mobile engineer  
**Hub branch:** `mobile/connector-first-codec-v3`  
**Duration:** 4–5 working days  
**Depends on:** Pack 0; integration testing depends on Pack D

### Owned files

- `apps/mobile/src/redesign-v2/live/codecCapability.ts`
- `apps/mobile/src/services/veyvizPorts.ts`
- `apps/mobile/src/services/mobileWhepSessionRuntime.ts`
- `apps/mobile/src/services/mobileConnectorLiveSession.ts`
- `apps/mobile/src/services/mobileNativeMediaAdapter.ts`
- route telemetry and direct-session contract tests
- mobile live/fullscreen surfaces where fallback states are displayed

### Work

1. Run the actual H.265 offer probe once per runtime/device state and cache safely.
2. Add H.264 and H.265 codec capabilities to `requestStreamToken`/live-session requests.
3. Where supported by the native WebRTC binding, set codec preferences from the runtime’s actual capability list; do not edit SDP text manually.
4. Attempt connector peer first.
5. Allow ICE to choose direct host/srflx, then TURN.
6. Use cloud WHEP only when connector peer is unavailable or explicit legacy fallback is returned.
7. Preserve five-second bounded connector attempt and retry cooldown, but measure and tune on devices.
8. Maintain SD default in fullscreen.
9. Start HD only on explicit user selection.
10. Switch to MQTT JPEG only after machine-readable codec/media failure.
11. Record route, codec and fallback reason to the telemetry endpoint—not just console logs.
12. Show user-neutral states: direct/relay differences remain invisible unless diagnostics are opened.

### Tests

- H.265 probe true/false/error;
- capabilities included in API body;
- no manual SDP codec injection;
- direct connector success does not create cloud WHEP session;
- TURN connector-peer success does not create cloud WHEP session;
- connector failure causes one cloud fallback, not a loop;
- JPEG fallback starts only after supported failures;
- fullscreen SD default;
- explicit HD and return-to-SD lease behavior;
- background/tab change closes sessions;
- Android real-device tests across Wi-Fi, mobile data and UDP-blocked network.

### Done criteria

- H.265-capable Android device receives H.265 direct from connector;
- H.265-incapable device receives on-demand H.264;
- direct, TURN and legacy cloud routes are distinguishable in telemetry;
- no hidden/abandoned session continues streaming.

### Must not change

- web implementation;
- connector source;
- Terraform/Helm.

---

## Pack F — Web connector-first playback and product behavior

**Owner:** web engineer  
**Hub branch:** `web/connector-first-codec-v3`  
**Duration:** 5–6 working days  
**Depends on:** Pack 0; integration testing depends on Pack D

### Owned files

- `apps/web/components/webrtc/WebRTCPlayer.tsx`
- `apps/web/components/live/sd-playback-surface.tsx`
- `apps/web/components/live/live-grid.tsx`
- new web connector-session/signaling client module
- new BFF route for authorized live-peer lookup if required
- web route telemetry and tests

### Work

1. Reuse the existing real H.265 SDP probe.
2. Add safe codec preferences where supported; never fake SDP.
3. Implement authorized connector-peer lookup for web users.
4. Implement connector signaling/WebRTC session.
5. Prefer connector peer for active SD viewers.
6. Let ICE use direct then TURN.
7. Keep cloud WHEP as legacy fallback.
8. Preserve demand activation from visibility/virtualization.
9. Preserve MQTT JPEG fallback.
10. Preserve fullscreen SD default and explicit HD selection.
11. Ensure hidden, collapsed and off-screen cards hold no viewer demand.
12. Send route/codec/fallback telemetry.

### Tests

- browser capability probe matrix;
- Chrome/Edge/Firefox/Safari compatibility matrix where available;
- direct LAN and remote direct;
- TURN UDP/TCP/TLS fallback;
- H.265 unsupported → H.264;
- H.264 unavailable → JPEG;
- no HD on fullscreen open;
- explicit HD lease start/stop;
- virtualized card demand start/stop;
- old connector uses cloud path without breaking the card.

### Done criteria

- supported browser receives direct connector video;
- unsupported browser falls back without a black frame;
- no cloud WHEP session is created when connector direct/TURN succeeds.

### Must not change

- mobile implementation;
- connector implementation;
- infrastructure.

---

## Pack G — Route/cost/reliability telemetry

**Owner:** observability/cost engineer  
**Hub branch:** `ops/media-route-cost-telemetry`  
**Duration:** 3–4 working days  
**Depends on:** Pack 0

### Owned files

- new telemetry endpoint/schema and storage
- mobile/web telemetry adapters
- coturn allocation metrics configuration
- connector route/state metric fields
- GCP monitoring/log-based metrics/alerts
- cost-analysis scripts and dashboards

### Work

1. Implement the telemetry fields in Section 7.
2. Create direct-vs-relay dashboard.
3. Create codec/transcode dashboard.
4. Create NAT/media-LB/TURN byte dashboard.
5. Create AI Tailscale direct/DERP dashboard.
6. Add budget/forecast gates.
7. Add one-hour controlled flow-log mode for attribution; do not leave expensive verbose logging permanently enabled.
8. Add alerts for route regressions:
   - direct percentage suddenly drops;
   - legacy cloud fallback rises;
   - NAT bytes correlate with camera bitrate;
   - AI HD uses DERP for a sustained period;
   - transcode leases leak after viewer exit.

### Tests

- no secrets/SDP in telemetry;
- cardinality bounded by approved labels;
- missing telemetry cannot be interpreted as direct success;
- test sessions appear exactly once;
- cost extrapolation uses measured interval and units correctly.

### Done criteria

- architecture can be proven from measurements rather than inferred from configuration;
- seven-day forecast report is generated automatically.

### Must not change

- media route behavior;
- connector protocols;
- infrastructure routes.

---

## Pack H — Staging recovery and deployment

**Owner:** release/SRE engineer  
**Hub branch:** `deploy/staging-fixed-four-ip-cutover` created only after A–G integration  
**Duration:** 2–3 working days plus DNS/certificate waiting time  
**Depends on:** integration gate

### Phase H0 — read-only fact capture

Before changing staging, generate and retain:

- source commit and clean-worktree proof;
- Terraform plan and state backup;
- GKE version, cluster/zone and node-pool settings;
- public IP/forwarding-rule/quota inventory;
- node external IP inventory;
- Helm revisions/status;
- all pod states and Pending reasons;
- Mongo PV/PVC and reclaim-policy inventory;
- Mongo auth/network-policy phase;
- current DNS and certificate status;
- current connector versions and routes.

Do not trust the old narrative file as live state.

### Phase H1 — make existing staging safe to replace

1. Apply the already-planned missing Secret Manager IAM member if it is still missing.
2. Confirm Mongo data status and backups.
3. If staging still has the failed Helm release and no customer data, uninstall it only after proving Mongo PV retention and recording all current resources.
4. Remove/close obsolete forwarding rules only through Terraform/Helm ownership—not manual console drift.
5. Set DNS TTL to 300 seconds for the migration window.

### Phase H2 — infrastructure cutover

Preferred low-risk sequence:

1. Temporarily raise regional IP quota only for migration safety if required. This is not the final architecture.
2. Create the manual NAT IP and NAT gateway.
3. Create/migrate to private node pool.
4. Schedule and verify critical pods on private nodes.
5. Drain/delete public nodes so they release per-node public IPs.
6. Reserve/reuse the final shared media IP.
7. Deploy shared media Services and forwarding rules.
8. Verify the final four-IP invariant.

A zero-headroom migration may reuse existing addresses in a strict maintenance window, but it is riskier. The quota limit must never determine the final topology.

### Phase H3 — Hub runtime and edge

1. Run Pack A Foundation plan and approved apply back-to-back with no commit in between.
2. Deploy Pack B runtime with signed image digests.
3. Complete Mongo bootstrap/enforced two-pass sequence.
4. Verify `mongodb.auth.phase=enforced` and `mongodb.networkPolicy.mode=clients`.
5. Verify `runtime-config-controller` and `integration-dispatcher` are healthy.
6. Deploy app/hubingest edges.
7. Create the three staging media DNS records.
8. Wait for and verify certificates.

### Phase H4 — connector canary

1. Build/sign Pack C+D Linux connector release candidate.
2. Install on one non-customer canary connector and one camera.
3. Verify MQTTS state/control.
4. Verify RTSPS cloud fallback.
5. Verify AI HD direct Tailscale.
6. Verify mobile direct H.265 or H.264.
7. Force TURN fallback.
8. Verify web direct path.
9. Verify JPEG fallback.
10. Stop demand and prove all media sources/sessions terminate.

### Phase H5 — expand staging

- 1 camera → 3 cameras → all staging cameras;
- one connector profile at a time;
- Linux AMD64, ARM64/Pi, then Windows;
- rollback on any tenant-isolation, certificate, session-leak or route-regression finding.

### Done criteria

- staging app, hubingest, three media DNS names and private cluster are healthy;
- exactly four final external IPv4 roles;
- no node external IP;
- connector cloud fallback and AI direct both work;
- direct viewer and TURN fallback both work;
- no stale Helm revision or closed Mongo client policy.

---

## Pack I — Security, load, cost acceptance and production promotion

**Owner:** independent reviewer/SRE/security  
**Branch:** evidence only; no feature changes  
**Duration:** 7-day canary plus review  
**Depends on:** Pack H

### Functional matrix

- Mobile direct H.265.
- Mobile direct H.264.
- Mobile TURN UDP/TCP/TLS.
- Mobile legacy cloud fallback.
- Web direct H.265/H.264 where supported.
- Web TURN and legacy fallback.
- MQTT JPEG fallback.
- Fullscreen SD default and explicit HD.
- AI HD direct Tailscale.
- AI result ingest through hubingest.

### Security matrix

- wrong tenant denied;
- wrong camera denied;
- expired/revoked viewer ticket ends session;
- invalid connector cert denied;
- wrong MQTT topic denied;
- no public 8554;
- no secret or full SDP logging;
- connector management/control endpoints not exposed;
- Tailscale AI peer restriction proven;
- public node IP count zero.

### Reliability/load matrix

- HAProxy restart during camera publish;
- coturn restart during relayed session;
- connector restart/reconnect;
- node recreate/private-node migration;
- Redis restart and demand fail-safe;
- 50/100/target simultaneous SD viewer sessions;
- target simultaneous direct and TURN sessions;
- camera/NVR session budget on Pi and AMD64 profiles;
- no transcode/lease/session leak after disconnect.

### Cost matrix

For seven representative days measure:

- NAT GiB;
- media-LB GiB;
- internet egress GiB;
- TURN relay GiB and hours;
- direct-view percentage;
- legacy-cloud percentage;
- AI HD cloud bytes, expected near zero in direct mode;
- node, Redis, monitoring and logging costs;
- monthly forecast.

### Promotion gate

Production promotion requires:

- all P0/P1 tests pass;
- no cross-tenant defect;
- no secret leakage;
- final four-IP invariant;
- direct/relay route telemetry complete;
- monthly Cost Cell forecast ≤ USD 200 at current workload;
- documented rollback;
- signed connector bundles and Hub images;
- owner acceptance of single-zone Cost Cell availability.

---

## 10. Parallel-wave schedule

### Wave 0 — contract freeze: Day 1

Pack 0 only. No parallel implementation before field names, route names and endpoint contract are frozen.

### Wave 1 — parallel build: Days 2–6/8

Run simultaneously:

- Pack A — infrastructure;
- Pack B — shared media edge;
- Pack C — connector endpoint/AI contract;
- Pack D — connector viewer WebRTC;
- Pack E — mobile;
- Pack F — web;
- Pack G — telemetry.

Rules:

- each pack owns its file set;
- contract changes go through Pack 0 owner;
- no pack edits generated environment artifacts by hand;
- daily integration rebase, but no premature merge into the deploy branch.

### Wave 2 — integration: 2–3 days

1. Merge Pack 0.
2. Merge A and B; render and validate infrastructure/chart.
3. Merge C and D; build connector RC.
4. Merge E and F against D contract.
5. Merge G.
6. Run complete Hub and connector test suites.
7. Build, scan, sign and retain exact digests/artifacts.

### Wave 3 — staging canary: 2–3 days

Pack H deployment and canary sequence.

### Wave 4 — measured acceptance: 7 days

Pack I evidence collection and cost forecast.

### Wave 5 — production

Promote exact reviewed artifacts. Do not rebuild different binaries after acceptance.

---

## 11. Coordinator instructions

The coordinator must maintain one daily table:

| Pack | Branch/commit | Owner | Tests | Blocker | Artifact/evidence | Merge approval |
|---|---|---|---|---|---|---|

Coordinator rules:

1. Never accept “implemented” without commit, tests and a stated unverified boundary.
2. Never let an engineer change both the contract and a consuming implementation without Pack 0 review.
3. Never let generated tfvars/Helm files become the source of truth.
4. Never deploy an unpinned image or connector archive.
5. Never apply a Terraform plan after a commit/configuration change.
6. Never infer selected media route from configuration; require telemetry.
7. Never call H.265 supported merely because the device has an HEVC decoder; require the actual WebRTC offer.
8. Never allow AI HD to silently fall back to cloud.
9. Never allow fullscreen to auto-start HD.
10. Never close Pack H until MongoDB is enforced/clients and every restarted service reconnects.
11. Never promote until the seven-day cost forecast meets the stated budget.

---

## 12. Final expected architecture outcome

At completion:

- Veyviz has four fixed public IP roles regardless of GKE node count.
- GKE nodes are private.
- Cloud NAT exists but no longer carries bulk media.
- cloud-bound connector RTSP/MQTT uses public mTLS service names.
- AI HD stays direct over Tailscale.
- mobile and web prefer connector-to-viewer WebRTC.
- H.265 is used only when the actual WebRTC runtime offers it.
- H.264 is started only on demand.
- MQTT JPEG is the last on-demand fallback.
- TURN is a fallback relay, not the universal path.
- cloud MediaMTX is legacy/compatibility fallback rather than the compulsory middleman for every viewer.
- fullscreen remains SD unless HD is explicitly selected.
- all routes, codecs and costs are measurable.
- stale plans cannot be mistaken for current architecture.
- staging and production share one topology and one versioned connector/hub contract.
