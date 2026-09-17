> **SUPERSEDED — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the architecture this document reasons about, where relaying every stream is the
> configured default and the viewer's only STUN is Google's public server — the decided end state is
> connector-first viewing with STUN/TURN/TURNS on one fixed regional address, and TURN is one named
> route among seven, not the path. The measurements below stand; the conclusions drawn from them do not.
> Kept as history. Do not implement from this document.

# Video path: why every stream is relayed today, what direct would save, what it would take

**Status:** FINDINGS — read-only investigation. No code changed, nothing deployed. Release verdict stays `NOT_READY`.
**Date:** 2026-08-02
**Scope:** the live-video path only (connector → MediaMTX → viewer). Recording, playback and AI paths are out of scope.
**Reader:** Product Owner. Section 1 and section 3 are the plain-language ones; sections 2, 4 and 5 carry the numbers and the caveats.

---

## 0. The short version

Every live stream in the product today travels through one rented middleman machine in Google Cloud, and it does so **because we configured it that way on purpose** — not because customers' home or office networks force it. No stream has ever been attempted directly. The customer's network quality has never once entered the decision.

That middleman costs roughly **5 US cents per camera per hour watched** in bandwidth charges alone. At 100 customers each watching one hour a day, that is about **$151 a month** — which on its own exceeds the entire $100–150/month ceiling set for the cloud project.

For the on-prem box, the middleman is worse than expensive: there is no one to rent it from. A home customer who paid once for a box has no subscription paying for a relay in Google Cloud. Direct is not an optimisation for the box shape — it is the only shape that works.

**The recommended first move is not to change the video path. It is to start measuring it.** Right now a release build of the phone app records nothing about whether a stream went direct or relayed, so any claim about the change is unfalsifiable. The measurement is a few dozen lines in one file, on a code path that already calls the browser statistics API for another reason.

---

## 1. Why every stream is relayed today

### 1.1 The mechanism, in ordinary words

Two computers that want to send video to each other first exchange a list of addresses where each can be reached. Each side offers every address it has. They then try the combinations until one works. If neither side offers a usable address, the only remaining option is for both to meet at a rented middleman with a known public address — a "relay" — and have it copy the video from one to the other.

Our video server currently offers **exactly one address: the relay's**. It offers no address of its own. So there is nothing for the phone to try directly, no matter how good the phone's connection is. The list of possible routes has exactly one entry in it, and that entry is the relay.

### 1.2 Cause A — deliberate configuration (this is the whole cause today)

The video server is told, in its own configuration, not to listen for direct connections at all:

`deploy/k8s/base/live-video/mediamtx/workload.yaml:28-30`

```yaml
webrtcLocalUDPAddress: ''
webrtcLocalTCPAddress: ''
webrtcICEServers2: []
```

Both local listen addresses are blank. In MediaMTX, that combination means the server publishes no address of its own and can only be reached through the relay servers it is given.

The relay it is given arrives at runtime as an environment variable, not in the file above — the empty `webrtcICEServers2: []` is a decoy:

`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:8553-8561` sets `MTX_WEBRTCICESERVERS2_0_URL` from the overlay
`deploy/helm/veyviz-hub/values.yaml:958` — `mediamtx-webrtc-turn-url-overlay: turn:34.14.194.77:3478?transport=tcp`

Note that the server's own path to the relay is pinned to **TCP**, not UDP. Video over TCP is the slower and more fragile of the two.

This is not accidental drift. A build gate refuses to ship the chart unless those two addresses stay blank, and its own error text states the intent:

`tools/deploy/validate-helm-runtime-chart.mjs:1456-1471`

```
"mediamtx-config must set webrtcLocalUDPAddress: '' so browser WebRTC media uses the
 existing TURN edge instead of a public MediaMTX UDP IP"
"mediamtx-config must set webrtcLocalTCPAddress: '' so browser WebRTC media does not
 advertise private pod TCP candidates"
```

So the relay-only shape is a stated security choice — do not expose a second public media surface, do not risk leaking private cluster addresses — that was made, written down, and then locked with a gate. It is a defensible choice. It is simply also the single reason 100% of streams are relayed.

**Corroborating detail:** the relay's own configuration deliberately does _not_ block the private `10.x` address range, unlike the other two private ranges, precisely because the video server's address is a private `10.x` cluster address that the relay has to be able to reach:

`deploy/k8s/base/live-video/turn/workload.yaml:27-28` — denies `172.16/12` and `192.168/16`, and pointedly not `10.0.0.0/8`
`tools/deploy/validate-helm-runtime-chart.mjs:1486-1490` — a gate that _fails the build_ if someone "tidies up" that omission

That omission is load-bearing for the cloud shape and must not be removed.

### 1.3 The viewer side is not the problem

Both the phone and the web browser are handed a public address-discovery server, so both can and do work out their own public address:

`deploy/helm/veyviz-hub/values.yaml:952` — `stun-uris-overlay: stun:stun.l.google.com:19302`
`apps/web/components/webrtc/WebRTCPlayer.tsx:85` — `FALLBACK_ICE_SERVERS: [{ urls: ['stun:stun.l.google.com:19302'] }]`

This is wasted effort under the current configuration. The viewer works out a perfectly good public address for itself and then discovers the server has offered only a relay address to pair it with. A previous internal review (`docs/web-simplification/cost-reduction-plan.md:200-234`) reached the same conclusion independently.

Neither client forces relaying on its own account. There is **no `iceTransportPolicy: 'relay'` anywhere in the repository** — a whole-repo search returns zero matches. The phone builds its connection with only a bundling option set:

`apps/mobile/src/services/mobileReactNativeWebRtcAdapter.ts:57-60`

```ts
const peer = new module.RTCPeerConnection({
  bundlePolicy: 'max-bundle',
  iceServers: normalizeIceServers(iceServers),
});
```

### 1.4 Cause B — network topology (contributes nothing today, will matter later)

Today, customer network topology contributes **zero**. It cannot: with only one candidate route on offer, there is no second route for a firewall or a shared internet address to rule out. Whether a customer is on excellent fibre or on a heavily-restricted corporate network, the outcome is identical.

Topology _would_ become the deciding factor the moment the server offers a real address of its own, and it is genuinely a problem in the cloud shape for a different reason: in Google Kubernetes Engine the video server runs on a private `10.x` address with no public address of its own. Giving it a directly reachable address is real work and real new exposure (see §4.5), not a config flag.

The local/legacy single-machine profile in this repository is already the direct shape, because a single VM did have its own public address:

`mediamtx.yml:13` — `webrtcLocalUDPAddress: :8000`
`mediamtx.yml:17-21` — `webrtcAdditionalHosts: ['127.0.0.1', 'hub.localtest.me', '34.100.173.12', 'app.veyviz.com']`

That file is a working reference for what an on-prem box's configuration looks like. It is not a guess.

### 1.5 The obvious-looking switch is a trap

There is an existing flag named `WEBRTC_P2P_ONLY`. It reads like the switch for this work. It is not.

`services/signaling/src/index.ts:961-979`

```ts
const stuns = parseCsv(process.env.ICE_STUNS);
const turns = parseCsv(process.env.ICE_TURNS);
const p2pOnly = (process.env.WEBRTC_P2P_ONLY || '').toLowerCase() === 'true';
const servers: IceServer[] = [];
if (stuns.length) servers.push({ urls: stuns });
// When P2P-only enabled, omit TURN to force host/srflx candidates only
if (!p2pOnly && turns.length) servers.push({ urls: turns, username, credential, realm });
return servers;
```

Setting it to `true` removes the relay from the list the **viewer** receives. It does nothing to the video server, which keeps offering only its relay address. The result would be a viewer with no route at all. Worse, if address-discovery servers were also unset, the returned list is empty, and the phone treats an empty list as a hard failure:

`apps/mobile/src/services/mobileWhepSessionRuntime.ts:567-569`

```ts
return iceServers.length
  ? { ok: true, data: iceServers, meta: {} }
  : unavailable('Mobile live network credentials are unavailable.');
```

Flipping that flag ends mobile live video. It does not enable direct video. It is currently `'false'` in the production template (`runtime-bundle.yaml:1706`) and should stay there.

### 1.6 Confidence

| Claim                                                    | Confidence                                                                                                                                                                               |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server offers only a relay address, by configuration | **Verified** — three files, plus a build gate whose error text states the intent                                                                                                         |
| No client-side setting forces relaying                   | **Verified** — zero repo-wide matches for `iceTransportPolicy`                                                                                                                           |
| Therefore 100% of live streams relay today               | **High confidence, not measured.** It follows necessarily from the configuration, but no telemetry in any deployed build records it. See §5.1                                            |
| The web player shares the same situation                 | **Partially checked.** Its address-discovery fallback and its statistics reader were read (`WebRTCPlayer.tsx:85`, `:786-793`); the rest of the file was not. Treat as likely, not proven |

---

## 2. What the relay costs — arithmetic you can check

**Everything in this section is an estimate.** The bandwidth _rate_ comes from this project's own measured usage; the _volume_ comes from an assumed viewing pattern, which is the part most likely to be wrong.

### 2.1 The rate, from our own bill

`docs/web-simplification/WORK-LOG.md:194` records the measured line: **internet egress, 204.7 GiB, $24.56**.

```
$24.56 ÷ 204.7 GiB = $0.1200 per GiB
```

That matches Google's standard list rate, which is a good sign that the reading is sound. **Rate used below: $0.12 per GiB sent to the internet.**

### 2.2 The stream size

`docs/connector-pi-deployment-user-guide.md:271` — the configured ceiling is `SD_TRANSCODE_MAXRATE_KBPS=1200`.
`docs/connector-pi-deployment-user-guide.md:354-355` — one real observation: `HD 15 fps | 1080 kbps` and `SD 0 fps | 974 kbps`.

Both figures sit near 1 megabit per second. **Working figure: 1 Mbit/s.** The 1.2 Mbit/s ceiling is shown alongside as the pessimistic case.

### 2.3 One camera, watched for one hour

```
1,000,000 bits/s × 3,600 s          = 3,600,000,000 bits
                                     ÷ 8 = 450,000,000 bytes
                          ÷ 1,073,741,824 = 0.419 GiB
                                0.419 GiB × $0.12 = $0.0503
```

**≈ 5 US cents per camera-hour watched** (≈ 6 cents at the 1.2 Mbit/s ceiling: `0.503 GiB × $0.12 = $0.0604`).

### 2.4 One hundred customers, one hour a day, one month

```
100 customers × 1 hour/day × 30 days = 3,000 camera-hours
3,000 × 0.419 GiB                    = 1,257 GiB
1,257 GiB × $0.12                    = $150.86 per month
```

**≈ $151 a month** (≈ $181 at the 1.2 Mbit/s ceiling).

For perspective, the GCP monthly ceiling for the whole project is **$100–150**. One hundred customers watching one hour a day would consume the entire budget in video bandwidth alone, before a single machine, database or load balancer is paid for.

### 2.5 The number that matters more: how much viewing fits in the budget

If we allow $30/month of the ceiling for live video bandwidth:

```
$30 ÷ $0.12/GiB      = 250 GiB
250 GiB ÷ 0.419 GiB  = 597 camera-hours per month
597 ÷ 30             ≈ 20 camera-hours per day
```

**About 20 customer-hours of live viewing a day, across all customers combined, is what today's relay-everything design fits inside a $30/month bandwidth allowance.** That is the real ceiling on the cloud shape as configured.

### 2.6 A possible second charge on the same video — NOT verified

The video server reaches the relay by connecting **out to the relay's public address** (`turn:34.14.194.77:3478?transport=tcp`), not over an internal cluster path. If that outbound leg is processed by Cloud NAT, the same video is billed twice: once on the way to the relay, once on the way to the phone.

The NAT rate, from the same measured bill (`WORK-LOG.md:190`, 1,029.8 GiB processed for $52.03):

```
$52.03 ÷ 1,029.8 GiB = $0.0505 per GiB
0.419 GiB × $0.0505  = $0.0212 extra per camera-hour  (+42%)
100-customer month:  $151 → ≈ $214
```

**This is unverified.** Google may route traffic to an in-region external address internally without charging NAT. This project's own cost review explicitly refuses to split the NAT and egress lines until network flow logging is running (`docs/web-simplification/cost-validation-2026-07-31.md:165-170`, which records the two lines together at **$427.57/month** and states plainly that "no figure should be quoted for either one until flow logging runs"). Do not budget on the +42% figure. Do note that the honest range for the 100-customer month is **$151–$214**, not a single number.

### 2.7 A capacity ceiling worth knowing about

The relay is one pod with a 500 millicore CPU limit and a 512 MiB memory limit, `replicas: 1` (`deploy/k8s/base/live-video/turn/workload.yaml:39`), and a relay port range of `min-port=49152` to `max-port=50175` — **1,024 ports** (`:17-18`).

That is a hard ceiling of roughly 1,024 simultaneous streams across every tenant, web and mobile combined. In practice the CPU limit will bind well before the port range does, though **at what number is a guess and was not measured**.

More urgently: **that single pod is a single point of failure for all live video, for every tenant, today.** One restart drops every stream at once. This is not caused by the on-prem work and is not fixed by it; it is a live availability gap that exists right now and is documented independently at `docs/web-simplification/cost-reduction-plan.md:217-222`.

---

## 3. The three routes, in plain words

### Route 1 — Same network, direct

The phone and the box are on the same Wi-Fi. Video goes straight across the living room, over the home router, and never touches the internet. Fastest, cheapest, most private. Costs nothing and cannot be metered by anyone.

This is what UniFi Protect and Synology Surveillance Station do by default, and it is why they feel instant on home Wi-Fi.

### Route 2 — Direct across the internet

The phone is somewhere else — on mobile data, at the office — and connects straight to the box or server across the internet. Video does not pass through any rented middleman. Cheap for us, fast for the customer.

This works when **at least one of the two ends can be reached from the outside**. That asymmetry matters enormously and is often missed:

- **Cloud shape:** the server end is a machine in a datacentre. Once it offers a real address, almost any phone can reach it, because only one side needs to be reachable. This is the _easy_ case.
- **On-prem shape:** the box sits in a home, behind a home router, usually with no reachable address of its own. Phone-behind-router to box-behind-router is the _hard_ case, and it frequently fails outright.

### Route 3 — Through a relay

Both ends give up on reaching each other and meet at a rented middleman with a known public address, which copies every video packet from one to the other. Always works. Always costs. Always adds delay, because the video takes a detour through a datacentre — in our case a datacentre in Mumbai, over TCP, even if the phone and the camera are in the same building.

**This is 100% of our traffic today.**

### Roughly what share each route would serve

**These shares are professional judgement, not measurement. This repository contains no data on any of them** — see §5.2. They are offered so the sections above have a shape, and should be replaced by real numbers before any money is spent on the basis of them.

| Route                  | Cloud shape (server has a public address)                              | On-prem box shape                                                                         |
| ---------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Same network, direct   | Essentially never — the server is in a datacentre, the customer is not | **Probably the majority of viewing time.** People watch home cameras from home            |
| Direct across internet | **Most of the remainder.** One reachable end is usually enough         | Uncommon without extra work — most home boxes have no reachable address                   |
| Relay needed           | A minority: networks that block direct traffic outright                | The rest of remote viewing — and this is exactly where a box customer has no relay to use |

### Why "peer to peer" fails more often than people expect

**Many homes and nearly all mobile customers share one internet address.** Indian broadband providers increasingly place many customers behind a single public address, and Indian mobile networks do so almost universally. When both ends are behind that kind of shared address, neither can be reached from the outside and direct connection typically fails. There is no configuration on our side that fixes this; it is a property of the customer's provider.

**Corporate and guest networks block direct video.** Office firewalls commonly block the fast video protocol entirely, and guest Wi-Fi often permits only ordinary web traffic. Such customers will always relay.

**Consequence for the on-prem box, stated plainly:** a home customer on a shared-address broadband line, watching from a shared-address mobile network, is the double-hard case. Direct will fail. They will need a relay — and by design they are not paying a subscription for one. **How a no-subscription box customer watches from outside the home is an unresolved product question, not an engineering detail.** Options exist (customer-run port forwarding, a small paid remote-access add-on, a shared relay funded some other way), but they are business decisions and this document does not pick one.

---

## 4. What it would take to try direct first, smallest change first

Ordered smallest to largest. Each entry names the file, the rough size, and what could break.

### 4.1 FIRST STEP, RECOMMENDED — measure what actually happens

**File:** `apps/mobile/src/services/mobileReactNativeWebRtcAdapter.ts`
**Size:** roughly 20–40 lines, one file plus its contract test.
**What it does:** report, on every successful stream in a release build, whether the connection ended up direct or relayed.

This is genuinely small because the code **already calls the browser statistics API on that path for a different reason**. `waitForRenderableMedia` at `:186-196` calls `peer.getStats()` in a loop, and `renderableMediaEvidence` at `:237` already walks the resulting report looking for decoded-frame counters. Reading the selected route's type out of the same report is a few extra lines in a function that already exists.

The current diagnostic is not a substitute, for two separate reasons:

1. It is switched off in shipped builds. `apps/mobile/src/services/mobileWhepSessionRuntime.ts:232-234` guards it behind `__DEV__`, and `summarizeIceCandidates` at `:605-623` only runs there.
2. Even in development it reads the **server's offered address list**, not the route actually chosen. It reports what was on the menu, not what was eaten.

**What could break:** nothing in the media path if the read is strictly read-only. The real risk is a privacy one — the statistics report contains actual IP addresses. **Report only the category (`host` / `srflx` / `relay`) and never an address.** The existing diagnostic already redacts addresses into classes at `:615-619` and is a good pattern to copy.

**Why first:** everything below this line is an investment argued for on the basis of a share that nobody has measured. This step makes every later claim falsifiable. Two weeks of it produces the numbers that §3's table currently guesses at.

### 4.2 Second — let the on-prem box's video server offer its own address

**File:** a box profile reusing the shape already in `mediamtx.yml:13,17-21`. No new mechanism needs inventing.
**Size:** configuration only, no application code.
**What could break:** nothing in the cloud, **provided the change is made as a separate profile**. The gate at `tools/deploy/validate-helm-runtime-chart.mjs:1456-1471` must stay in force for the GKE chart. If someone relaxes the shared assertion instead of adding a profile, the next cloud deploy could start advertising private `10.x` cluster addresses publicly, or consume a second public IP that another gate explicitly refuses (`:1308`). **Scope the gate; do not delete it.**

Note that once the box offers a real address, the phone's existing behaviour handles the rest without changes: standard connection negotiation tries the direct route and falls back on its own. "Try direct, fall back to relay" is not something we build — it is what the protocol already does, once both sides offer more than one option.

### 4.3 Third — let a relay-free deployment start at all

**Files:** `services/signaling/src/index.ts:225-233` and `apps/mobile/src/services/mobileWhepSessionRuntime.ts:567-569`.
**Size:** roughly 10 lines and 5 lines respectively.

The signalling service refuses to boot without relay settings:

```ts
if (
  !process.env.ICE_TURNS ||
  (!TURN_STATIC_AUTH_SECRET && (!process.env.TURN_USER || !TURN_PASS)) ||
  !process.env.TURN_REALM
) {
  throw new Error('CRITICAL FATAL: WebRTC ICE/TURN environment variables are missing ...');
}
```

A box with no relay cannot start the service at all. Separately, the phone treats an empty address list as failure (quoted in §1.5), where on a LAN an empty list is the correct and sufficient answer.

**What could break:** this guard is doing real work today. Without it, a cloud deployment that lost its relay settings would start up healthy and silently serve no video to anyone. **Gate the relaxation on an explicit deployment-profile setting and fail closed when the profile is unset** — never simply delete the check. Same for the phone: it must be able to tell "the server deliberately returned no relay" apart from "the request to the server failed", which today look identical.

### 4.4 Fourth — the on-prem box needs a real TLS identity. This is the big one.

**File:** `apps/mobile/src/services/mobileWhepSessionRuntime.ts:678-685`

```ts
function normalizedBaseUrl(baseUrl: string) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('secure base URL required');
```

**Do not relax this to allow plain `http://`.** It is a genuine security boundary, and it is one shared code path — weakening it for the box weakens it for every cloud customer at the same time.

A box on a home LAN still needs a real, verifiable secure identity. That means either a per-box hostname with an automatically-renewed certificate, or a private certificate authority the app is built to trust. **This is the single largest piece of work in the on-prem shape and it is not a video problem at all** — it blocks every screen in the app, not just live video. It should be planned as its own item and not smuggled into the video path work.

### 4.5 Fifth — direct in the cloud shape. Do not start this yet.

Giving the cloud video server a directly reachable address requires a public path to it — a dedicated load balancer or node-level networking — plus an additional-hosts list, plus reopening a security decision that was deliberately made and gated. It costs roughly another $10/month in load balancer charges (the bill shows 4 forwarding rules at $40.18 — `WORK-LOG.md:192`) and a gate explicitly refuses consuming another public address (`validate-helm-runtime-chart.mjs:1308`).

**Recommendation: do not do this until §4.1's measurement exists.** In the cloud shape the server is the reachable end, so the potential saving is large — but "large" here is currently a guess, and the change reopens a documented security decision. Buy the measurement first; it costs a few dozen lines.

### 4.6 Separately and urgently — the relay is a single point of failure today

`deploy/k8s/base/live-video/turn/workload.yaml:39` sets `replicas: 1`. Every live stream, every tenant, web and mobile, flows through that one pod. One restart drops all of them simultaneously.

This is unrelated to the on-prem work, is not fixed by it, and is arguably more urgent than any of it. The prior cost review notes that the relay holds no shared state across connections and so **can be scaled to a second replica behind the existing load balancer** (`docs/web-simplification/cost-reduction-plan.md:217-222`). That is a one-line change with a real availability payoff. It is outside this document's scope but should not be lost.

---

## 5. What could not be determined, and what would settle it

### 5.1 Whether streams actually relay 100% of the time

**Not measured. Cannot be measured from a shipped build.** The conclusion follows necessarily from the configuration, but no deployed build records the route taken. The mobile diagnostic is `__DEV__`-only (`mobileWhepSessionRuntime.ts:232-234`) and reads the offered list rather than the chosen route; the web player reads only inbound stream counters (`WebRTCPlayer.tsx:786-793`) and no route information at all.

**Settles it:** §4.1 — read the selected route type out of the statistics report the code already fetches.

### 5.2 What share of real customers could go direct

**No data exists anywhere in this repository.** The shares in §3 are professional judgement about how these networks behave in general, applied to Indian broadband and mobile conditions. They are not measurements of our customers, and there is currently no way to make them into measurements.

**Settles it:** §4.1 shipped, then roughly two weeks of real usage. That produces a per-customer, per-network answer instead of an industry rule of thumb.

### 5.3 Whether the video is billed once or twice

**Unresolved, and deliberately so.** The server reaches the relay over the relay's public address, which may or may not incur network-translation charges. This project's own cost validation refuses to split the two network lines until flow logging runs (`cost-validation-2026-07-31.md:165-170`).

**Settles it:** enable VPC flow logs and read the billing SKU breakdown for one month. Until then, budget the 100-customer month as a **range, $151–$214**, and do not quote a single figure.

### 5.4 Whether the phone's negotiation works at all without a relay

The phone waits for its full address list before sending a single connection offer (`mobileWhepSessionRuntime.ts:205-210`) rather than sending addresses as it finds them. That is fine in principle for a LAN-direct connection, but **it has never been exercised** — every stream ever negotiated by this code had a relay available. The empty-list refusal at `:567-569` means the untested path has never even been reachable.

**Settles it:** one box on a bench, one phone on the same Wi-Fi, once §4.2 and §4.3 exist. This is a half-day of on-device work, not an investigation.

### 5.5 The real per-stream size

`974 kbps` is **one observation, on one deployment, on one camera** (`docs/connector-pi-deployment-user-guide.md:355`). Every cost figure in §2 scales linearly with it. A customer running higher-quality streams doubles their own bill line; a fleet averaging 600 kbps cuts it by 40%.

**Settles it:** the relay already tracks bytes per allocation, and the connectors already publish a `bitrate` field over MQTT (`services/mqtt-bridge/README.md:14`). The data exists; nobody is collecting it.

### 5.6 What binds the relay's capacity first

The 1,024-port range is a hard arithmetic ceiling; the 500-millicore CPU limit is very likely the real one. **Which, and at what number, is a guess.**

**Settles it:** a load test against the existing relay, or reading the pod's CPU usage against concurrent stream count from metrics already being collected.

### 5.7 Whether the web player shares the same three blockers

**Partially checked only.** Two lines were read and confirm the pattern (`WebRTCPlayer.tsx:85`, `:786-793`); the file was not read in full. Any on-prem work touching the web client must re-verify rather than assume the mobile findings transfer.

### 5.8 The on-prem remote-access product decision

**Not an engineering unknown — a business one.** A no-subscription box customer on a shared-address home line, watching from a shared-address mobile network, cannot connect directly and has no relay of their own. What that customer is offered is undecided, and no amount of code investigation settles it. It blocks the shape of §4.4 and §4.2 both, and it should be decided before either is built.
