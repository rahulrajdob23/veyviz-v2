# Pack 11 — Connector Self-Onboarding and Camera Intake

**Outcome:** a paying customer gets video flowing into Veyviz without a Veyviz engineer
present. They download a personalized installer, run it on a box in their building, the
box enrols itself, cameras are discovered or entered once, and the setup screen shows
"video arriving" within seconds of truth. Every machine that ever connects to us is
traceable to a verified, paying customer.

**Depends on:** Pack 03 (tenant exists at runtime), Pack 09 (payment/approval precedes
enrolment). The public machine front door must be proven live (see WI-3).
**Feeds:** Pack 07 (AI activates per camera only after this pack delivers the feed and
calibration), the per-camera billing grid (pack 07 addendum).

**Added 2026-08-04 from the owner's journey walkthrough.** This step was absent from
packs 00–10, and it is the hardest step in the customer journey because it runs on
hardware and networks we do not control. The July video outage — days of dark cameras
traced to one DNS setting on one box in a customer's shop — is the standing evidence.

## Current state (verified in this repo; connector internals live in the connector repo)

- Device enrolment machinery **exists and is tested**: device-identity issues one-time
  bootstrap tokens (hashed, TTL-clamped, single-consume, restored on failed issuance)
  for `subject_kind: device` exactly as for service clients, and issues per-device
  certificates under the tenant's CA
  (`services/device-identity/migrations/001_device_identity_authority.sql:68-77`,
  `device-identity-authority.service.ts:466-545`). Nothing wraps a customer experience
  around it — every install so far was done by a Veyviz engineer by hand.
- The **public, certificate-checked machine front door is built but never proven**: the
  chart supports a public-LB mTLS ingress mode with fail-closed render guards
  (machine-ingress mode work, task log 2026-08-03), but today's connectors reach us
  through the private tailnet, which a self-serve customer cannot join.
- Topology already models sites, cameras, zones, per-camera calibration readiness
  (`services/topology/src/models/camera-calibration-readiness.model.ts`), and an
  **AI camera registry** that external AI consumes
  (`services/topology/src/services/ai-camera-registry.service.ts`).
- The dashboard has a **floor-map view with per-floor occupancy**
  (`apps/web/components/dashboard/hub-dashboard.tsx:1254` `FloorMap`), but the map
  image is a single built-in placeholder (`/floorplans/default.svg:214`) — **no
  per-tenant floor-plan upload exists anywhere** (grep: no `floorPlan` field in
  topology or web lib). WI-6 closes this.
- Camera RTSP credentials are configured on the connector at the site; the hub never
  stores them. Keep that stance — it is a real privacy selling point.

## WI-1 — Identity chain: no anonymous machines, ever

The owner's requirement, verbatim in intent: anyone who gets a connection to our server
through the connector package must be a genuine, known, paying customer.

The chain, every link recorded and queryable in the operator portal:

```
verified business details (Pack 09 signup: legal name, contact person,
address, tax/registration field - exact fields are owner decision)
  -> verified admin email
  -> payment or operator approval (Pack 09 WI-2)
  -> tenant ACTIVE
  -> enrolment token minted (only now; tied to tenantId + requesting admin,
     TTL-limited, single-use - existing device-identity machinery)
  -> personalized installer download (download event logged: who, when, which token)
  -> device enrols, receives certificate (device cert record: tenant, serial, time)
  -> feeds accepted only with that certificate
```

Two consequences engineers must build in:

1. **No enrolment before money/approval.** The setup screen and installer download do
   not exist for a tenant in `DRAFT`/`PENDING_APPROVAL`. A trial plan is still an
   approval — just a free one — so trials ride the same chain.
2. **The chain runs backwards too — but it REFUSES, it does not REVOKE.**
   **CORRECTED 2026-08-09 (pack 13 § 8).** This rule previously said suspension "revokes
   the device certificates". That is wrong and would be expensive: with a 3-day grace
   period (D11), a customer whose card expires would need every box re-enrolled — an
   engineer visit per site to recover from a failed payment. Pack 06 WI-2 already has the
   correct semantics and they stand: certificates are **not revoked** on suspend, they are
   **refused while suspended**, through the same machine-cutoff path as service clients,
   with the propagation SLA Pack 07 WI-4 builds. A box whose tenant stopped paying goes
   dark at the front door and comes straight back when they pay, with no re-enrolment.
   Revocation remains what it always was: deletion, compromise, or an explicit operator
   act — never a billing state.

## WI-2 — Personalized installer and one-command enrolment

- Setup screen (first-run checklist, WI-7) offers the connector package per tenant:
  the download is generated with the enrolment token and the ingest endpoint baked in.
- One command on the customer's box: install → enrol → certificate → report in.
  The box appears in the tenant's workspace as "connected, looking for cameras" within
  a minute, or shows a named failure (no outbound 443, clock skew, token expired).
- Target hardware tiers, stated in the product, not buried in docs:
  - **Trial:** a laptop or spare PC. Allowed, labelled: "a machine that sleeps takes
    your cameras offline." Trial-grade banner stays until the connector runs on
    always-on hardware.
  - **Production:** an always-on box — theirs (server, NVR-adjacent PC) or ours (the
    on-prem box direction already decided; same installer, pre-imaged).
- Failure honesty rules from the connector's own history: the installer must verify
  DNS resolution and time sync before declaring success, and every silent-exit path
  found in the July post-mortem gets a loud message instead.

## WI-3 — The public machine front door, proven

Self-serve cannot depend on joining our private network. Work item: switch the
already-built public-LB mTLS ingress mode on in staging, and prove it with the
standing negative proofs (no client cert → refused; revoked cert → refused within the
Pack 07 WI-4 SLA; wrong-tenant cert → refused). The tailnet path remains for
Veyviz-managed sites; the certificate chain is identical on both doors.

## WI-4 — Camera intake: NVR/DVR vs IP cameras (owner-flagged)

The RTSP world is not uniform, and the credential model changes by source type. The
intake flow models this explicitly:

| Source type           | What the customer has                          | Credentials                                                                                 | How cameras appear                                      |
| --------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **IP camera, direct** | Each camera on the LAN with its own RTSP URL   | Per-camera username/password                                                                | One discovered device = one camera slot                 |
| **NVR / DVR**         | One recorder box fronting 4/8/16 channels      | **One** credential set for the recorder; per-channel RTSP paths that differ by manufacturer | One discovered device = N camera slots, one per channel |
| **Manual RTSP**       | Anything else (odd vendor, VPN-reached stream) | Whatever the URL needs                                                                      | Customer pastes the URL per slot                        |

Requirements:

- **Discovery:** ONVIF probe on the local network where supported; NVR channel
  enumeration for the major manufacturers (start with the two most common in our
  market, add by demand); manual entry as the always-available fallback.
- **URL templating per manufacturer** for NVR channels (the per-channel path patterns
  differ per brand) — a small, versioned template table shipped with the connector and
  updatable without reinstalling.
- **Credentials never leave the building.** Camera and NVR credentials are entered on
  the connector's local setup page (or the product UI proxying to the box over its
  authenticated channel) and stored only on the box. The cloud stores slots, labels
  and health — never camera passwords. State this in the product.
- **Matching:** discovered cameras/channels are dragged onto the placeholder slots
  created at signup (Pack 03 topology bootstrap). An 8-channel NVR fills 8 slots in
  one action. Unmatched extras create new slots (and feed the billing grid).

## WI-5 — "Video arriving" truth on the setup screen

Per camera slot: `no device` → `device connected, no stream` → `stream arriving` →
`stream healthy` (frames in the last N seconds, from the ingest side, not the box's
own claim). The customer must see success or failure themselves within seconds,
without calling us. This state also feeds the Pack 02 operator inventory, so support
sees exactly what the customer sees.

## WI-6 — Floor maps per site (owner-requested)

The dashboard already renders floors with live occupancy; give tenants the map itself:

- Upload a floor plan image (or PDF page) **per site**, optionally per floor, during
  onboarding or later — owned by topology alongside sites/zones, with the same
  tenant scoping as everything else it stores.
- Place cameras on the map by dragging camera slots onto positions; the existing
  `FloorMap` dashboard component reads the tenant's uploaded plan instead of
  `/floorplans/default.svg`, and occupancy/status render on the customer's real
  geometry.
- Optional at signup (Pack 09 collects it if offered), always available from the
  first-run checklist; a site with no uploaded map keeps today's placeholder without
  nagging.
- Gates: new upload surface = content-type/size validation, image sanitization, and
  tenant-scoped storage prefixes; strings in en + ar.

## WI-7 — First-run checklist (ties Packs 04, 07, 11 into one screen)

One screen the tenant admin lands on after first login, each row honest and clickable:

```
1. Install your connector            [download - WI-2]
2. Connect your cameras              [discovery/matching - WI-4]
3. Video arriving                    [live per-camera truth - WI-5]
4. Upload floor maps  (optional)     [WI-6]
5. Calibrate cameras + draw zones    [self-serve, or "ask Veyviz to do it"]
6. Choose AI per camera              [Pack 07 grid - billing starts per camera at go-live]
7. Set notification channels         [existing settings screen, pulled into the flow]
8. Invite your team                  [Pack 04 invitations]
```

Row 5's "ask Veyviz to do it" is deliberately not a phone call: it raises a
support-access request that grants our operator time-boxed, audited access through the
Pack 05 JIT mechanism — the assisted path uses the same door as everything else, with
the banner and the audit trail, never a backdoor.

## WI-8 — Connector modernization (Phase 0 of self-serve; owner-authored plan)

**Owner-authored and committed as `6e4fdeae` in the connector repository
(`connector_sd_on_demand`), 2026-08-20.** This work item exists so the plan is tracked
here alongside everything that depends on it; the connector repository stays the
authority for its own implementation detail. **Blocked on the owner having the box in
hand** — the acceptance is on real hardware, not on staging alone.

Why it is Phase 0: WI-1..WI-7 above all assume a customer can download a connector,
enrol it, and see video arrive. Today, on `veyviz-staging`, that last hop does not
complete — see the measurement below. Until it does, the self-serve checklist has a row
that cannot go green, and pack-14's drawing chain has no live frame for a human to draw
on.

### The measurement this work item answers (2026-08-20, live cell)

Read from the running pod and from both connector repositories, not from a profile:

| link                                      | measured                                                                                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| what the hub tells a connector            | `RTSP_PUBLISH_PUBLIC_BASE = rtsps://stream-ingest-staging.veyviz.com:8555` (`kubectl exec deploy/api-gateway-core -- printenv`)                                                                                                                    |
| is that address healthy                   | **yes** — TLS 1.3 completes, real certificate, 2833 bytes read. Nothing is dead.                                                                                                                                                                   |
| what the door requires                    | `deploy/helm/veyviz-hub/templates/machine-ingress.yaml:153` — `bind *:8555 ssl crt … ca-file … verify required`. Its own comment says why: MediaMTX can serve RTSPS but cannot verify a client certificate, so the mutual half is done at HAProxy. |
| does the connector speak it               | **no, and it never did.** `rtsps`, `tls.Config`, `TLSConfig` are **zero matches** in the media publisher of BOTH `connector_linux_bundle` (the version that worked at customer sites) and `connector_sd_on_demand`.                                |
| so why did it ever work                   | the working deployment published **plain RTSP over the tailnet**, where tailscale supplies encryption and peer authentication. The device certificate is used on the API side — bootstrap, rotation, publish-ticket — never on the video itself.   |
| enrolment parity between the two versions | `config/enrollment-package.json.example` is **byte-identical apart from line endings**; the newer repo only ADDS `stream_auth.py` for the tailnet direct feed. The enrolment contract did not change.                                              |

**Therefore: not a connector defect and not a hub defect.** It is a transport mismatch —
staging receives on the public mutual-TLS door, and no connector version has ever spoken
that door. That is the gap WI-8 closes.

### The certificate does not carry the names the hub hands out (measured 2026-08-20)

Found while investigating why the committed profile names `ingest-staging.veyviz.com`
while the live cell serves `stream-ingest-staging.veyviz.com`. The disagreement is not
cosmetic and the stale-looking value is not dead — it is the value the SERVER CERTIFICATE
followed.

Live certificate on the RTSPS door, read with `openssl s_client` against
`stream-ingest-staging.veyviz.com:8555`:

```
subject=O=Veyviz, CN=vernemq
X509v3 Subject Alternative Name:
    DNS:vernemq, DNS:vernemq.veyviz-staging, DNS:vernemq.veyviz-staging.svc,
    DNS:vernemq.veyviz-staging.svc.cluster.local,
    DNS:veyviz-staging-machine-ingress.tail4507f4.ts.net,
    DNS:ingest-staging.veyviz.com
```

The two names the hub actually hands connectors — `stream-ingest-staging.veyviz.com`
(RTSPS publish) and `mqtt-ingest-staging.veyviz.com` (MQTT control) — **are not on it.**
The only public name on it, `ingest-staging.veyviz.com`, resolves to `136.69.109.31`,
where nothing serves 8555 or 8883.

Root cause, two generators that disagree and were never compared:

| what                                 | source                                                                                                                    | value for staging                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| addresses handed to connectors       | `tools/deploy/generate-terraform-helm-runtime-values.mjs:312-313` (`mediaServiceNames`)                                   | `stream-ingest-staging`, `mqtt-ingest-staging` |
| names put in the certificate SAN     | `tools/deploy/render-greenfield-target-profile.mjs:1092` (`mqtt_server_additional_dns_names`, from `config.ingestDomain`) | `ingest-staging`                               |
| the committed profile's publish base | same renderer, `:1296`/`:1302`, also from `config.ingestDomain`                                                           | `ingest-staging`                               |

The renderer's own comment at `:1085-1089` states the invariant it is breaking: _"a
public-load-balancer environment has to carry the public ingest hostname here as well, or
every connector rejects the hub on hostname mismatch."_ The four-IP media shape introduced
three separate media names; `mediaServiceNames` followed it and the SAN list did not.

**Why nobody hit it:** every real connector has been on the tailnet, and the tailnet name
IS on the certificate. The mismatch only bites on the public door — which is exactly the
door WI-8 step 2 is about to start using.

**Consequence for WI-8, and it is a precondition rather than a detail:** step 5's "video
flows through the public door with the card" **cannot pass** until the certificate carries
`stream-ingest-staging.veyviz.com`, and the control channel cannot validate either until
it carries `mqtt-ingest-staging.veyviz.com`. A connector that correctly verifies the
server will refuse the hub on hostname mismatch even after it learns to present a client
certificate. A connector that does NOT verify would connect — which is worse, not better.

**Deliberately NOT fixed here.** Owner instruction, 2026-08-20: no streaming changes in
either the connector or the hub. The fix is a one-line source change (feed the SAN list
from the same `mediaServiceNames` the runtime values use, rather than from `ingestDomain`)
plus a certificate reissue and a deploy — none of which is authorised, and the reissue is
the part that needs planning rather than the edit. Recorded so WI-8 sequences it before
step 5 rather than discovering it on the hardware.

### The five steps, as the owner wrote them

1. **Point it at the right building.** The address is compiled in; make it a setting.
   Control channel to `mqtt-staging.veyviz.com`, video to `media-staging.veyviz.com`.
   This alone removes the tunnel's fragile naming from the camera path, which is what
   caused the 36-hour blackout.
2. **Give the video arm a wallet, do not retrain the arm.** The video-sending code is
   proven at real sites and is not touched. A small local doorman process rides on the
   box: the video code hands it parcels exactly as before, and the doorman presents the
   certificate at the public door. Smallest possible change to proven code.
3. **Issue the identity.** Staging mints the box a certificate and registers it and its
   cameras under a test customer — by hand this once; the self-serve token flow (WI-2)
   automates it later.
4. **Fix the known trap while in there.** Today, if the control channel drops, video
   stops silently while every indicator stays green. After: the box retains its last
   instructions and raises an alarm when it loses contact. On-demand behaviour stays;
   silent failure goes.
5. **Prove it on real hardware, measured.** Control channel connects with the
   certificate; video flows through the public door with the certificate (**the part
   that has never been exercised**); a live frame on the console; pull the control cable
   and get an alarm rather than silence; revoke the certificate and get a refusal.

### What this unblocks

- WI-3 (enrolment), WI-5 (video-arriving truth) and WI-7 row 3 can go green for a
  customer who is not on our tailnet.
- **pack-14 Phase B's drawing screen gets a real frame**, so "a human drew this zone"
  becomes signable rather than asserted. Until then the drawing chain is provable from
  the measurement hop onward only.

### Recorded and deliberately NOT acted on

- `_validate_publish_url_endpoint` (`publish_auth.py:41-56`) checks only for loopback, so
  a hub returning a plain `rtsp://` public address would be published unencrypted. Safe
  while the transport is the tailnet; it stops being safe the moment step 1 lands, so
  step 2 must land with it.
- No change was made to any streaming configuration in this repository or in either
  connector repository. Owner instruction, 2026-08-20: _"I dont want you to change
  anything related to streaming both in connector and our hub application."_

## Verification

- End-to-end drill on staging with a real spare PC and one real IP camera + one NVR:
  signup → pay/approve → download → enrol → discover → match → video arriving →
  calibrate → AI live — no Veyviz human in the loop, timed per stage.
- Identity-chain negative proofs: expired token refused; second use of a token
  refused; enrolment attempt for a suspended tenant refused; certificate of a deleted
  device refused at the public door.
- Laptop-sleep drill: suspend the trial machine, confirm the product reports the
  outage honestly (camera offline alert, checklist row regresses) instead of green.
- Floor map: upload, place cameras, see occupancy on the customer's own map; oversized
  or wrong-type files refused with a readable message.
