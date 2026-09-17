# TURN pre-merge baseline — 2026-08-14

**Subject:** the state of the TURN doors immediately BEFORE Merge A
(`docs/platform/multi-tenant-provisioning/delivery/07-product-media-flow-and-public-doors.md` § 4 —
fold TURN TCP into the machine-ingress HAProxy door and delete the `turn-tcp` Service).

**Why it exists:** the project-global `IN_USE_ADDRESSES` meter reads **4.0 / 4.0**. There is no spare
door, so Merge A cannot be stood up alongside the old one. `turn-tcp` must be **deleted** for the
merged door to exist — no A/B, no side-by-side, and no rollback that is not itself a delete. If
TURN-over-TCP is broken after the merge and nobody measured it working before, nobody can say whether
the merge broke it. This file is that measurement.

- Captured from trunk `E:/vw/integration`, branch `integration/mtp`, HEAD `45878d40`.
- Read-only throughout. No `apply`, `delete`, `patch`, `scale`, `create` or `edit` was run. The only
  writes were network packets (`turnutils_uclient` / a STUN client) and the files in this directory.
- Helm release `veyviz-staging` revision **14**, status `deployed`.
- Raw captures in `raw/`. Every claim below is labelled `built` (measured on the live system),
  `decided-not-built`, or `investigated-and-unanswered`.

**Re-read this file after Merge A.** Section 10 is the diff checklist.

---

## 0. Headline

| # | Question | Answer |
|---|---|---|
| 1 | ICE URLs clients are handed | 4 entries; **2 of them ride the `turn-tcp` door** |
| 2 | TURN allocation over **UDP 3478** | **WORKS** — 3/3 external runs, relay handed back |
| 3 | TURN allocation over **TCP 3478** | **WORKS** — 3/3 external runs, relay handed back |
| 4 | TURN allocation over **TLS 5349** | **allocates, but the certificate is unusable by a browser** |
| 5 | Does coturn advertise the shared VIP? | **Yes, unconditionally — an HAProxy hop cannot change it** |
| 6 | Does live video work end to end right now? | **Cannot be measured. There is no live source at all.** |
| 7 | Rollback | recreate `turn-tcp`; ~2–4 min; **only possible while the ingest rule is not created** |
| 8 | `$mtlsPorts` invariant | quoted in § 8; **must be deliberately amended, and a real property is given up** |
| 9 | `L3_DEFAULT` contradiction | **`delivery/07:125-126` is WRONG about GCP.** GKE-controller half is unanswered |

**The two findings that most change the shape of Merge A, both measured and both against the
prevailing assumption:**

1. **Per-client source IP is ALREADY lost on the TURN doors, non-deterministically.** The scout's
   Merge A "blocker 3" reasoned that putting HAProxy in front would collapse the client IP. It is
   already collapsed. Across three runs coturn saw the real client IP on some flows and a GKE **node**
   IP (`10.50.0.43`) on others — same client, same second, different transports. Merge A therefore
   makes an existing non-determinism deterministic; it does not introduce a loss. See § 3.
2. **`turns:` — one of the three TURN URLs handed to every browser and phone — cannot work in a real
   client today.** The certificate is issued by a private CA and does not carry the name it is
   advertised under. Merge A cannot break TURNS from a browser, because TURNS from a browser has
   never worked. See § 4.

---

## 1. The ICE configuration clients are actually given — `built`

Read from the deployed ConfigMap, not from the chart. `raw/04-signaling-config.yaml`.

```
$ kubectl get configmap signaling-config -n veyviz-staging -o yaml
ICE_STUNS: stun:turn-staging.veyviz.com:3478
ICE_TURNS: turn:turn-staging.veyviz.com:3478?transport=udp,turn:turn-staging.veyviz.com:3478?transport=tcp,turns:turn-staging.veyviz.com:5349?transport=tcp
TURN_REALM: veyviz.com
TURN_USER:  veyviz-turn
```

`turn-staging.veyviz.com` resolves to `34.47.148.169`, the shared media IP.

| ICE entry | Transport | Forwarding rule it rides | Touched by Merge A |
|---|---|---|---|
| `stun:turn-staging.veyviz.com:3478` | UDP | `turn-udp` (`a3e2ae96…`) | no |
| `turn:…:3478?transport=udp` | UDP | `turn-udp` (`a3e2ae96…`) | no |
| `turn:…:3478?transport=tcp` | TCP | **`turn-tcp` (`a3590540…`)** | **YES — deleted** |
| `turns:…:5349?transport=tcp` | TCP/TLS | **`turn-tcp` (`a3590540…`)** | **YES — deleted** |

**Two of the four ICE entries ride the door Merge A deletes.** Merge A must therefore cover both TCP
transports; covering 3478 alone leaves `turns:` pointing at a dead port.

### The advertised username is not the one in the ConfigMap — `built`

`TURN_USER: veyviz-turn` is a **fallback that is never used**, because `TURN_STATIC_AUTH_SECRET` is
set. The credential actually minted is the TURN REST API form
(`services/signaling/src/index.ts:1108-1113`):

```js
const expiresAt  = Math.floor(Date.now() / 1000) + 5 * 60;
const username   = `${expiresAt}:signaling`;
const credential = createHmac('sha1', TURN_STATIC_AUTH_SECRET).update(username).digest('base64');
```

and coturn runs `--use-auth-secret --static-auth-secret=<TURN_STATIC_AUTH_SECRET> --realm=veyviz.com`
(`raw/06-turn-deploy.yaml`, container args). Every allocation below was driven with **that exact
credential form**, derived from the live secret, so the proof is against the real client contract
rather than an invented user. **The credential lifetime is 5 minutes; the allocation lifetime the
server returns is 600 s** (§ 2) — two different clocks, and they are routinely conflated.

---

## 2. Real TURN allocations — `built`

Two vantage points were used, and the difference between them is itself a finding.

### 2a. From inside the cluster — DOES NOT prove the door

`raw/probe.sh`, `raw/08-alloc-via-public-vip.txt`. `turnutils_uclient` (already present at
`/usr/bin/` in the deployed coturn image) driven against `34.47.148.169` from inside the coturn pod.
All three transports allocated successfully.

**But it never left the cluster.** A STUN Binding from the same place returns:

```
$ kubectl exec -n veyviz-staging deploy/turn -c turn -- turnutils_stunclient -p 3478 34.47.148.169
0: INFO: IPv4. UDP reflexive addr: 169.254.42.1:47922        <- the GKE node dataplane address
$ ... turnutils_stunclient -p 3478 127.0.0.1
0: INFO: IPv4. UDP reflexive addr: 127.0.0.1:46600           <- control
```

`169.254.42.1` is the node's local dataplane address. Traffic to the load-balancer VIP from inside the
cluster is short-circuited and **never touches the Google forwarding rule**. Recorded because it is
the natural way to run this test and it silently proves the wrong thing.

### 2b. From outside the cluster — this is the baseline

`raw/turn-external-probe.mjs` (node stdlib only, no dependencies), run from the operator workstation
so it traverses the real forwarding rule. It drives, per transport: an unauthenticated STUN Binding,
then a `401` challenge, then a **fully authenticated TURN Allocate** using the credential piped
directly from the pod (never displayed).

Three runs: `raw/11-external-probe.json`, `…-run2.json`, `…-run3.json`.

| Run | Transport | Binding | **Allocate** | Relayed address handed back | Lifetime | RTT |
|---|---|---|---|---|---|---|
| 1 | UDP 3478 | OK | **OK** | `34.47.148.169:50147` | 600 s | 84 ms |
| 1 | **TCP 3478** | OK | **OK** | `34.47.148.169:49640` | 600 s | 73 ms |
| 1 | **TLS 5349** | OK | **OK** | `34.47.148.169:50012` | 600 s | 90 ms |
| 2 | UDP 3478 | OK | **OK** | `34.47.148.169:49542` | 600 s | 79 ms |
| 2 | **TCP 3478** | OK | **OK** | `34.47.148.169:49842` | 600 s | 75 ms |
| 2 | **TLS 5349** | OK | **OK** | `34.47.148.169:49832` | 600 s | 87 ms |
| 3 | UDP 3478 | OK | **OK** | `34.47.148.169:49790` | 600 s | 96 ms |
| 3 | **TCP 3478** | OK | **OK** | `34.47.148.169:49991` | 600 s | 84 ms |
| 3 | **TLS 5349** | OK | **OK** | `34.47.148.169:49899` | 600 s | 78 ms |

**9 of 9 allocations succeeded.** Every relayed address is the shared VIP `34.47.148.169` with a port
inside the configured `min-port=49152 … max-port=50175` range. The `401` challenge carried
`realm: veyviz.com` and a nonce on every attempt, so long-term-credential auth is genuinely enforced —
the unauthenticated Allocate was refused every time.

**Control:** the same probe against **TCP 8555** (the machine-ingress door) connects in 45 ms and then
returns **no STUN reply in 8 s** on all three runs. The doors are distinguishable; a green result
above is not something that answers on any port.

---

## 3. Source IP is already lost, and non-deterministically — `built`

`XOR-MAPPED-ADDRESS` reports the source address coturn observed.

| Run | UDP 3478 | TCP 3478 | TLS 5349 |
|---|---|---|---|
| 1 | `10.50.0.43` (node) | `10.50.0.43` (node) | `49.47.194.14` (real client) |
| 2 | `10.50.0.43` (node) | `10.50.0.43` (node) | `49.47.194.14` (real client) |
| 3 | `49.47.194.14` (real client) | `10.50.0.43` (node) | `10.50.0.43` (node) |

`10.50.0.43` is node `gke-…-app-e2-3cfaad39-7m5n`. The single coturn pod runs on the **other** node,
`…-nmjq` / `10.50.0.45` (`raw/07-turn-pods.txt`). Both TURN Services are
`externalTrafficPolicy: Cluster`, so a flow that lands on the node without the pod is SNAT'd to that
node's address and a flow that lands on the node with the pod keeps the client address. Which node a
flow lands on is a hash of its 5-tuple.

**Consequence for Merge A, and it cuts the other way from the prevailing assumption:** the concern
recorded against Merge A was that inserting HAProxy would collapse the per-client source IP that
coturn sees. That IP is already collapsed on roughly two thirds of flows, unpredictably, and coturn's
`total-quota=1024` / `user-quota=12` are per-user rather than per-IP anyway. Merge A replaces an
unreliable source IP with a consistently wrong one. **It is not a regression from a working state**,
and the "must be measured, not reasoned" item is now measured.

---

## 4. TURNS on 5349 allocates, but no browser can use it — `built`

From the external TLS probe (`raw/11-external-probe.json`, `probes[2].tls`):

```json
"protocol": "TLSv1.3",
"cipher":   "TLS_AES_256_GCM_SHA384",
"subject":  { "O": "Veyviz", "CN": "turn.veyviz.com" },
"issuer":   { "O": "Veyviz", "CN": "veyviz-staging live-video device CA" },
"altNames": "DNS:turn.veyviz.com, DNS:turn, DNS:turn.veyviz-staging, DNS:turn.veyviz-staging.svc",
"validTo":  "Aug  9 14:17:16 2027 GMT",
"authorized": false,
"authorizationError": "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
```

Two independent failures against a real client:

1. **Private CA.** Issued by `veyviz-staging live-video device CA` — the internal device CA. No
   browser or phone trusts it.
2. **Wrong name.** Clients are handed `turns:turn-staging.veyviz.com:5349`.
   **`turn-staging.veyviz.com` is not in the SAN list.** Even with the CA trusted, hostname
   verification fails.

The allocation only succeeded because the probe used `rejectUnauthorized: false` (and
`turnutils_uclient` likewise does not verify without `-E`). **`built`: the TURNS transport is
reachable, terminates TLS 1.3, and allocates a relay. `built`: it cannot be used by any client that
verifies certificates, which is every browser and every phone.**

This is owner-action item 4 in `context/CURRENT_TASK.md` ("a publicly trusted TURN certificate"),
still outstanding — now with the exact reason, both halves of it.

**It also removes a risk from Merge A**: the TURNS leg cannot be regressed by the merge because it
does not currently work from a real client. It should still be carried through the merge, because
fixing the certificate is a separate and smaller job than re-adding a door later.

---

## 5. Does coturn advertise the shared VIP, and would HAProxy change that? — `built`

Deployed configuration, `raw/05-turn-config.yaml`:

```
listening-port=3478
tls-listening-port=5349
min-port=49152
max-port=50175
external-ip=34.47.148.169          <- bare form, no "/<private>" mapping
realm=veyviz.com
total-quota=1024
user-quota=12
stale-nonce=600
no-loopback-peers
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255      (and 100.64/10, 169.254/16, 172.16/12, 192.168/16)
```

There is **no** `listening-ip` and **no** `relay-ip`. Coturn logs
`NO EXPLICIT LISTENER ADDRESS(ES) ARE CONFIGURED` and discovers `127.0.0.1` and the pod IP
`10.52.1.174`, then substitutes `external-ip` into what it hands back.

**Would an HAProxy hop change what coturn advertises to the client? No — and this is measured, not
reasoned.** The in-cluster probes (§ 2a) never touched the load balancer, arrived from
`169.254.42.1`, and coturn *still* handed back `34.47.148.169:<relay-port>`. `external-ip` is a static
substitution applied unconditionally; it is not derived from the observed socket. An HAProxy hop
changes the observed socket and nothing else.

**This directly answers the risk `delivery/07:151-155` names** — *"coturn advertises the shared VIP
via `external-ip`; a proxy in front can break that"*. On this configuration it cannot. `built`.

Two residuals stated rather than glossed:

- **`XOR-MAPPED-ADDRESS` would change**, from a node IP / the real client to the HAProxy pod IP
  (`10.52.x.x`). That is the server-reflexive candidate a client derives from a TURN server. It is
  already wrong on most flows (§ 3), and the browser's srflx candidate comes from the `stun:` URL,
  which rides the untouched UDP door. Low consequence, but it is a change.
- **The relayed leg is untouched.** Relay ports `49152-50175` are UDP-only and served by the
  `turn-udp` rule, which Merge A does not modify. What Merge A puts at risk is the client↔server TCP
  leg — which for `?transport=tcp` also carries the relayed media itself, as ChannelData over the same
  socket. HAProxy `defaults` is `mode tcp` with `timeout client 1h` / `timeout server 1h`
  (`deploy/helm/veyviz-hub/templates/machine-ingress.yaml:136-142`), comfortably longer than the 600 s
  allocation lifetime, so a plain passthrough frontend is the right shape and the timeouts do not
  need changing. `investigated-and-unanswered`: throughput and latency of relayed media through the
  extra hop were not measured, because no media source exists to relay (§ 6).

### One behavioural change nothing else has named — `built`

`turn-tcp` uses the **shared** L4 health check `k8s2-w9dgo2hh-l4-shared-hc` against the coturn pods
(it is `externalTrafficPolicy: Cluster`). `machine-ingress-public` uses its **own** health check
against the HAProxy pods (it is `externalTrafficPolicy: Local`).
Source: `raw/service annotations`, § 7 below.

After Merge A the TURN TCP door's health is measured on **HAProxy**, not on coturn. If coturn dies,
the merged door keeps passing health checks and TURN-over-TCP blackholes instead of the door being
withdrawn. Today a dead coturn removes the `turn-tcp` endpoint. This is a genuine reduction in
failure signalling and it should be closed with an HAProxy `backend … server coturn … check`, which
the existing `mediamtx_rtsp` and `vernemq_mqtts` backends already use.

---

## 6. Does live video work end to end right now? — `built`, and the answer is that it cannot be measured

**There is no live source. Nothing is publishing and nothing is viewing.**

```
$ kubectl exec -n veyviz-staging deploy/signaling -c signaling -- wget -qO- http://mediamtx:9997/v3/paths/list
{"itemCount":0,"pageCount":0,"items":[]}
   rtspconns      -> {"itemCount":0,...}
   rtspsessions   -> {"itemCount":0,...}
   webrtcsessions -> {"itemCount":0,...}
```

`raw/12-mediamtx-paths.json`, `raw/13-mediamtx-sessions.txt`.

MQTT confirms it independently — the only connected clients are two of our own services, both from
in-cluster pod addresses, and **no connector and no camera** (`raw/14-vernemq-sessions.txt`):

```
| user             | client_id       | is_online | peer_host   |
| veyviz-bridge    | mqttjs_d26be5eb | true      | 10.52.0.159 |
| veyviz-signaling | mqttjs_413f93e8 | true      | 10.52.1.173 |
```

**What this means, stated plainly and carried forward:** end-to-end live video is **not proven
working today**, and it is not proven broken either — it is unmeasurable, because no camera is
connected to this cell. **The post-merge proof therefore cannot run either, unless a source is
arranged first.** Any "TURN still works after the merge" claim built only on allocations (§ 2) proves
that a relay is handed out, not that a frame reaches a screen.

The strongest proof available without a camera is § 2 plus a synthetic relayed-data test — and that
last part is blocked here, because coturn's `denied-peer-ip` list covers every RFC1918 range, so no
in-cluster peer can be the far end of a relay. `investigated-and-unanswered`.

---

## 7. The exact rollback — `built` for the resource facts, `decided-not-built` for the procedure

**What has to come back:** the `turn-tcp` Service, which the GKE L4 controller reconciles into a
regional forwarding rule, a backend service, a NEG, and three firewall rules. Live names
(`raw/` service annotations, `raw/02-forwarding-rules.txt`):

```
forwarding rule   a3590540adb234c4098a32b87487df69   (TCP 3478,5349 on 34.47.148.169)
backend service   k8s2-w9dgo2hh-veyviz-staging-turn-tcp-rqtttj7f
NEG               k8s2-w9dgo2hh-veyviz-staging-turn-tcp-rqtttj7f   (zone asia-south1-b)
firewall          k8s2-w9dgo2hh-veyviz-staging-turn-tcp-rqtttj7f
                  k8s2-w9dgo2hh-veyviz-staging-turn-tcp-rqtttj7f-deny
health check      k8s2-w9dgo2hh-l4-shared-hc   (shared; not deleted with the Service)
pinned address    networking.gke.io/load-balancer-ip-addresses: veyviz-staging-shared-media-ip
```

**Procedure:** `helm rollback veyviz-staging <pre-merge revision> -n veyviz-staging`. Current release
is revision **14**, `deployed` (`helm history`, `raw/`). Nothing else has to be undone — the address
`veyviz-staging-shared-media-ip` stays `IN_USE` by the other two regional rules throughout, and
`turn-staging.veyviz.com` already points at it, so **no DNS change and no DNS propagation wait**.

**How long:** ~2–4 minutes in the normal case — a few seconds for the Helm rollback, then the L4
controller recreating the forwarding rule, backend service, NEG and firewalls, which is the slow part.
It has not been rehearsed. `investigated-and-unanswered` on the exact figure.

### The rollback has a hard precondition, and it is the whole reason to be careful

Door arithmetic:

| State | Doors | Meter | Spare |
|---|---|---|---|
| Today | website (global) + machine-ingress + turn-tcp + turn-udp | **4 / 4** | **0** |
| After Merge A | website + **merged TCP front** + turn-udp | 3 / 4 | 1 |
| After Merge A **+ ingest rule created** | the above + ingest (global) | **4 / 4** | **0** |

**Rollback is only free while the ingest forwarding rule has not been created.** Once it is, the meter
is full again and recreating `turn-tcp` requires deleting a rule first — and the only one that can be
deleted without taking down the website, the merged media/connector door, or TURN UDP **is the ingest
rule itself**.

**Recommendation, stated as a recommendation and not a decision:** do not create the ingest forwarding
rule in the same operation as Merge A. Land Merge A, hold the freed slot empty for a soak, and create
the ingest rule as a separate later step. That keeps a one-command rollback available for the merge
that carries 100% of live video, and costs only the delay of a door that has never existed.

**Everything else on the ingest side already exists**, so creating that rule later is genuinely a
one-resource step (`raw/16-ingest-edge-resources.txt`):

```
target-https-proxy   veyviz-staging-ingest          EXISTS
url-map              veyviz-staging-ingest          EXISTS
backend services     veyviz-staging-ingest-api-core, veyviz-staging-ingest-api-alerts   EXIST
global address       veyviz-staging-ingest-ip = 136.69.109.31   RESERVED, zero users
certificate          veyviz-staging-ingest (ingest-staging.veyviz.com)   ACTIVE
forwarding rule      MISSING  <- the only thing the meter blocks
```

---

## 8. The `$mtlsPorts` invariant — `built`

`deploy/helm/veyviz-hub/templates/machine-ingress.yaml`. The rationale comment, lines **13-24**:

```
{{- /*
  Ports that carry a mutually authenticated protocol, and therefore the only
  ports that may ever be published on a public address:
    rtsps - TLS terminated by this gateway with `verify required` against the
            live-video device CA (see the rtsps frontend below).
    mqtts - TLS terminated by VerneMQ with REQUIRE_CERTIFICATE=on and CAFILE
            pointed at a bundle built from the same device CA.
  Plain "rtsp" (8554) is deliberately absent. It authenticates the publisher
  with a hub-minted ticket carried inside the RTSP session, which is fine behind
  a tailnet but is not a network-level identity: anything that can reach the
  port can speak to MediaMTX.
*/ -}}
```

The closed dict, line **25**:

```
{{- $mtlsPorts := dict "rtsps" $rtspsPort "mqtts" 8883 -}}
```

The guard and its `fail` message, lines **30-34**:

```
{{- range $publicPortNames -}}
{{- if not (hasKey $mtlsPorts .) -}}
{{- fail (printf "machineIngress.publicLb.ports may only contain mutually authenticated ports (rtsps, mqtts); %q is not one of them. Publishing it on a public load balancer would let anyone on the internet push video into the hub." .) -}}
{{- end -}}
{{- end -}}
```

And the annotation that asserts the same property on the rendered Service, lines **394-396**
(live value confirmed on the deployed Service):

```
connectivity.veyviz.com/mtls-terminator: "rtsps=8555:haproxy-verify-required,mqtts=8883:vernemq-require-certificate"
```

Pinned by `tools/deploy/machine-ingress-mode.test.mjs`, lines **59-71**:

```js
test('public machine ingress fails closed when the mutually authenticated listener is off', () => {
  // A public address with plaintext 8554 behind it lets anyone on the internet
  // publish video into the hub. Rendering must stop rather than ship the port.
  const withoutRtsps = renderFailure(['machineIngress.mode=public-lb']);
  assert.match(withoutRtsps, /machineIngress\.rtsps\.enabled=true/);
  assert.match(withoutRtsps, /unauthenticated RTSP publishes from the internet/);

  const publishingPlainRtsp = renderFailure([
    'machineIngress.mode=public-lb',
    'machineIngress.rtsps.enabled=true',
    'machineIngress.publicLb.ports={rtsp,rtsps,mqtts}',
  ]);
  assert.match(publishingPlainRtsp, /only contain mutually authenticated ports/);
  assert.match(publishingPlainRtsp, /"rtsp" is not one of them/);
```

and again at lines **118-130**, which asserts the rendered Service publishes exactly `[8555, 8883]`
with the comment `'only mutually authenticated ports may reach a public address'`.

### What would have to be amended, and what safety property is given up

TURN 3478 is **plaintext**. TURNS 5349 is **server-TLS with long-term-credential (HMAC) auth**.
**Neither is client-certificate authentication.** Adding either to `machineIngress.publicLb.ports`
requires:

1. widening `$mtlsPorts` at `:25`, or replacing it with two dicts (mutually authenticated ports, and
   an explicitly-enumerated exception list);
2. rewriting the `fail` message at `:32`, which currently states a claim that would become false;
3. rewriting the rationale comment at `:13-24`;
4. changing the `mtls-terminator` annotation at `:394-396`, whose own text says *"Every port below is
   mutually authenticated; the chart refuses to render if that ever stops being true"*;
5. changing the pinning test at `machine-ingress-mode.test.mjs:59-71` **and** the port assertion at
   `:118-130`.

**The property actually given up, stated so it is a decision rather than a side effect:** today, every
port on the public machine-ingress address requires the caller to present a certificate issued by the
live-video device CA. Anything without one is refused at the network layer, before any application
sees it. After the amendment that stops being true of the address as a whole: 3478 and 5349 would
accept any caller on the internet up to the STUN layer, and refuse them there instead — via the TURN
`401` challenge and HMAC credential proven working in § 2. That is a real authentication boundary, but
it is **application-layer and shared-secret**, not network-layer and per-device, and it sits on a port
that today refuses strangers outright.

**This is not an argument against Merge A.** That exposure already exists — `turn-tcp` publishes 3478
and 5349 on the *same public IP* today with no certificate requirement at all. The merge moves the
ports; it does not open them. What changes is that the *invariant statement* stops being true of the
address, so it must be restated honestly rather than quietly widened. **Nothing was amended here.**

---

## 9. The `L3_DEFAULT` contradiction — half settled

**Two committed documents disagree:**

- `delivery/07:125-126`: *"the hard constraint is that GCP cannot put TCP and UDP through one
  forwarding rule, so TURN UDP always stands alone."*
- `delivery/05:557-569`: *"GCP backend-service-based external passthrough NLBs support ip-protocol
  L3_DEFAULT (all protocols on ONE rule)… Do not write 'cannot' about ANY option without a meter
  reading either side."*

### Verdict on the GCP half: `delivery/07` is WRONG — `built`

Google's current documentation for backend-service-based regional external passthrough Network Load
Balancers (fetched 2026-08-14, `raw/17-gcloud-doc-l3default-extract.txt`,
<https://cloud.google.com/load-balancing/docs/network/networklb-backend-service>):

> Regional external passthrough Network Load Balancers support the following protocol options for
> each forwarding rule: **TCP, UDP, and L3_DEFAULT**. […] The L3_DEFAULT protocol option enables the
> regional external passthrough Network Load Balancer to load balance TCP, UDP, ESP, GRE, ICMP, and
> ICMPv6 traffic. […] the L3_DEFAULT option makes it possible for a **single forwarding rule to serve
> multiple protocols**.
>
> **L3_DEFAULT forwarding rules can only reference a backend service with protocol UNSPECIFIED.** If
> you're using the L3_DEFAULT protocol, you must configure the forwarding rule to **accept traffic on
> all ports** — either `--ports=ALL` in the CLI or `allPorts: True` in the API.

And the resource family in front of us is exactly that one, measured rather than assumed: all three
regional rules are backend-service-based external passthrough NLBs (`backendService` populated,
`target` empty, `loadBalancingScheme: EXTERNAL`, NEG-backed), on GKE **1.35.6-gke.1258000** with L4
subsetting enabled.

**So the sentence at `delivery/07:125-126` is false as written and must be corrected.** The
constraint is not "GCP cannot"; it is at most "the GKE Service controller may not emit it."

### Verdict on the GKE half: `investigated-and-unanswered`

Whether the `networking.gke.io/l4-regional-external` controller will emit an `L3_DEFAULT` rule for a
mixed TCP+UDP Service **cannot be settled read-only**, and it is the half that actually decides the
merge shape. What was established:

- **The open-source lineage takes the protocol from the FIRST Service port and has no `L3_DEFAULT`
  code path at all.** `kubernetes/ingress-gce`, `pkg/utils/utils.go:539-545`
  (`raw/15-ingress-gce-getprotocol.txt`):

  ```go
  func GetProtocol(svcPorts []api_v1.ServicePort) api_v1.Protocol {
      if len(svcPorts) == 0 {
          return api_v1.ProtocolTCP
      }
      return svcPorts[0].Protocol
  }
  ```

  `L3_DEFAULT` appears nowhere in that package. On this code path a mixed TCP+UDP Service would yield
  a single-protocol rule carrying only the first port's protocol — **silently dropping the other
  protocol's traffic**, which is a worse failure than an error, because it renders green.
- **This is not proof about GKE.** The `networking.gke.io/l4-regional-external` class is served by the
  GKE-managed L4 controller, a closed-source descendant of that code. Its behaviour on
  `1.35.6-gke.1258000` cannot be read from here.
- GKE's own documentation states the mixed-protocol prohibition only for **internal** LoadBalancer
  Services (*"you cannot expose both TCP and UDP ports in the same Service"*). It says nothing either
  way about external ones — an absence, not a permission.

**The honest position:** the GCP platform supports it; the GKE controller very probably does not, on
open-source evidence; and *"very probably does not"* is precisely the standard `delivery/05` forbids.
Settling it requires **applying** a mixed-protocol Service to the cluster and re-reading the meter and
the rule's `IPProtocol` / `allPorts` fields — a mutation, outside this baseline's mandate.

**It is cheap to settle and it should be settled before Merge A is built**, because if L3_DEFAULT
works, Merge A is a manifest edit rather than an HAProxy change and none of § 8's invariant surgery is
needed. Note the cost if it does work: `allPorts: True` means the merged TURN door accepts **every**
port on `34.47.148.169`, which is a materially wider public surface than the four ports open today and
would need its own decision.

---

## 10. Post-merge re-read checklist

Re-run and compare against this file:

```bash
# 1. Doors and meter — expect 3 rules and IN_USE_ADDRESSES usage 3.0
gcloud compute forwarding-rules list --project veyviz-staging \
  --format='table(name,region,IPAddress,IPProtocol,portRange,ports,backendService)'
gcloud compute project-info describe --project veyviz-staging --format='flattened(quotas)' | grep -A2 IN_USE_ADDRESSES

# 2. ICE list unchanged — all four entries must still be served
kubectl get configmap signaling-config -n veyviz-staging -o jsonpath='{.data.ICE_TURNS}{"\n"}{.data.ICE_STUNS}'

# 3. THE PROOF. Must be 9/9 allocate=OK, relay inside 34.47.148.169:49152-50175.
cd artifacts/media/turn-baseline-20260814/raw
kubectl exec -n veyviz-staging deploy/turn -c turn -- sh -c \
  'S=$(cat /run/secrets/veyviz/live-video/TURN_STATIC_AUTH_SECRET); U="$(( $(date +%s) + 300 )):signaling"; P=$(printf "%s" "$U" | openssl dgst -sha1 -hmac "$S" -binary | base64); printf "%s\t%s\n" "$U" "$P"' \
  | node turn-external-probe.mjs 34.47.148.169 turn-staging.veyviz.com
```

| Compare | Baseline | Merge A is broken if |
|---|---|---|
| TCP 3478 allocate | OK ×3 | any failure, or no `401` challenge |
| TLS 5349 allocate | OK ×3, TLS 1.3, `CN=turn.veyviz.com` | allocate fails, **or the certificate changes** (HAProxy must NOT terminate 5349) |
| UDP 3478 allocate | OK ×3 | any failure — would mean the merge touched a door it should not have |
| Relayed address | always `34.47.148.169:49152-50175` | anything else, especially a `10.x` address |
| Allocate lifetime | 600 s | shorter — would indicate a new timeout in the path |
| RTT | 73–96 ms | a large rise would be the extra hop costing more than expected |
| TCP 8555 control | connects, no STUN reply | a STUN reply here means the demux is wrong |

**And state honestly, both before and after: end-to-end live video is still not proven, because there
is still no camera publishing to this cell (§ 6).**

---

## 11. `notImplemented` / not measured

- **End-to-end live video, before or after.** No source exists (§ 6). This is the largest gap and it
  is not closeable from here — it needs a camera or a connector attached to the cell.
- **Relayed media through the merged hop.** Not measured, and not measurable in-cluster:
  `denied-peer-ip` covers every RFC1918 range, so no in-cluster peer can be the far end of a relay.
- **Whether the GKE L4 controller emits `L3_DEFAULT`** (§ 9). Needs an apply.
- **Whether the merged door's throughput/latency for relayed TCP media is acceptable.** Follows from
  the two items above.
- **coturn's quota behaviour under a collapsed source IP.** § 3 shows the IP is already collapsed on
  most flows, which weakens the concern, but concurrent allocations through one proxy IP were not run.
- **Whether the coturn TURNS certificate is publicly trusted.** Answered as **no** in § 4 — but from
  the *presented* chain over the wire, not by reading the mounted key material, which was not read.
- **HAProxy's actual behaviour with TURN frontends.** Nothing was rendered, applied or tested; § 5's
  timeout reading is from the chart source, not from a running merged config.
- **Rollback timing.** Reasoned from resource types, not rehearsed (§ 7).
- **Whether any connector is relying on the dead `ingest-staging.veyviz.com:8555/:8883` endpoints** the
  staging values advertise. Needs connector-side telemetry in another estate. Note § 6 measured that
  **no connector is connected at all**, so the answer today is almost certainly "nothing" — but that
  is a measurement of this instant, not of the fleet.

---

## Files

| File | What it is |
|---|---|
| `raw/01-services.txt` | all Services in the namespace with class / external IP / externalTrafficPolicy |
| `raw/02-forwarding-rules.txt` | the four forwarding rules, full listing |
| `raw/03-project-quotas.txt` | project quotas; `IN_USE_ADDRESSES` 4.0 / 4.0 |
| `raw/04-signaling-config.yaml` | the deployed ICE configuration |
| `raw/05-turn-config.yaml` | the deployed `turnserver.conf` |
| `raw/06-turn-deploy.yaml` | coturn Deployment, incl. the `--use-auth-secret` args |
| `raw/07-turn-pods.txt` | coturn pod / node placement |
| `raw/probe.sh` | in-pod allocation probe (credential-redacting) |
| `raw/08-alloc-via-public-vip.txt` | its output — all three transports allocate |
| `raw/09-coturn-log.txt` | empty; coturn logs no per-session lines at default verbosity |
| `raw/10-stun-inpod-vip.txt` | proof the in-pod probe was short-circuited (`169.254.42.1`) |
| `raw/turn-external-probe.mjs` | **the external STUN/TURN prover** — node stdlib, no deps |
| `raw/11-external-probe*.json` | its three runs — the actual baseline |
| `raw/12-mediamtx-paths.json`, `raw/13-mediamtx-sessions.txt` | zero paths, zero sessions |
| `raw/14-vernemq-sessions.txt` | two internal clients, no connector, no camera |
| `raw/15-ingress-gce-getprotocol.txt` | `GetProtocol` = first port's protocol, upstream source |
| `raw/16-ingest-edge-resources.txt` | the ingest edge exists but for its forwarding rule |
| `raw/17-gcloud-doc-l3default-extract.txt` | Google's `L3_DEFAULT` documentation, verbatim |
