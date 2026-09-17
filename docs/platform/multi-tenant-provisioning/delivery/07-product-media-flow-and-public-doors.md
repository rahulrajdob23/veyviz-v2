# 07 — The Product's Media Flow and Its Public Doors (canonical; read before any media, network or address work)

**Written 2026-08-10 after the owner corrected a wrong description of the product's own
media model.** This document exists because that model was written down **nowhere a session
reads**: the provisioning packs (00–13) cover tenancy and never describe media, and the media
architecture proposal lives outside the delivery set. Two consecutive sessions therefore
reconstructed it from memory and got it wrong — once in a customer-facing explanation, once in
an address budget that was counting the wrong unit entirely.

**Every claim below is marked `verified` (with file:line, read on `origin/integration/mtp`) or
`unverified-here` (the connector lives in a separate repository this session cannot read).
Do not promote an `unverified-here` line to fact without measuring it.**

---

## 1. The five flows. Learn these before designing anything that touches the network

| #   | Flow                                     | Direction      | When                                                                                         | Proves identity with                     | Door                                                       |
| --- | ---------------------------------------- | -------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| 1   | Customer uses the app (web or phone)     | in             | while a human is using it                                                                    | user login (Keycloak)                    | **Website**                                                |
| 2   | Connector control channel (MQTT)         | both           | **always connected**                                                                         | device certificate                       | **Machine ingress**                                        |
| 3   | SD / HD video to the hub (record + view) | in             | **on demand only**                                                                           | device certificate                       | **Machine ingress**                                        |
| 4   | HD_AI to the AI service                  | connector → AI | while the camera's AI is on                                                                  | device certificate                       | **`direct`: no hub door at all.** `cloud`: machine ingress |
| 5   | AI service posts alerts + metadata       | in             | when the AI has something to say                                                             | service-client certificate (strict mTLS) | **Ingest API**                                             |
| 6   | Live view relay (TURN)                   | out            | only while somebody is watching, and only when the phone cannot reach the connector directly | hub-signed ticket                        | **TURN TCP + TURN UDP**                                    |

### The corrections that produced this document

**WRONG (stated to the owner 2026-08-10):** _"The camera door is in use every second of every
day. The box pushes video to you continuously so you can record it and run AI on it."_

**RIGHT:**

- **SD and HD reach the hub ON DEMAND**, not continuously. `verified`: the demand path exists —
  `services/mqtt-bridge/src/index.ts:1595-1624` opens a fallback-demand session when a viewer
  websocket connects, renews it on a timer, and deletes it on disconnect. The task log records
  the hub side as already viewer-gated (conversion refuses to start with no live viewer and is
  killed when the last one leaves). `unverified-here`: the connector-side gate
  (`app.py`, SD gated on an MQTT-delivered policy that defaults to false).
- **HD_AI in `direct` mode never crosses a hub door.** `verified`:
  `libs/shared/src/types.ts:147` `aiHdDelivery?: 'cloud' | 'direct'`;
  `services/runtime-config-controller/src/stream-policy-owner.ts:87-95` — direct delivery
  **kills the cloud sink**, blanks `aiHdPath` and deletes any stale `aiHdUrl`, so the AI client
  gets its address from a read ticket built from the connector's own live listener report;
  `services/api-gateway/src/api/live/live.service.ts:287` and
  `rtsp-auth.service.ts:411,:427` gate the direct grant on the same field.
- **The alert at 2am comes back through the INGEST API door, not the camera door.** The AI
  service reads the stream from the connector and posts its result to us.
- **What genuinely never sleeps is the MQTT control channel**, and it is tiny. It is how policy
  and demand signals reach the box. Kill it and the box stops responding to anything — but no
  video is flowing through it.

**Deployment caveat, and it is why an earlier session got the opposite impression:** the sites
running today are on the **old always-publish connector build**. Observed behaviour on a live
site is therefore not evidence of the design. `unverified-here`, from the task log.

---

## 2. The doors. There are five, and two are commonly confused

A "door" is one **forwarding rule** — see §3 for why that word matters more than "address".

| Door                | Kind                             | Ports / paths                                                                | Serves                                                                            | Verified at                                                                             |
| ------------------- | -------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Website**         | global HTTPS LB                  | the app                                                                      | every customer browser and phone                                                  | `deploy/terraform/envs/prod/main.tf:1` (`browser_admin`)                                |
| **Ingest API**      | global HTTPS LB, **strict mTLS** | `/ingest-api`, `/ingest-bootstrap`, `/connector-api`, `/connector-bootstrap` | **external AI services posting alerts and metadata**, and connector enrolment/API | `global-edge/main.tf:256`; paths at `runtime-bundle-cost-cell.yaml:833,:910,:911,:1119` |
| **Machine ingress** | regional TCP LB                  | 8555 RTSPS (`verify required`), 8883 MQTTS, 3478 TURN TCP, 5349 TURNS        | **connector video (on demand) + connector control (always) + TURN TCP relay**     | `templates/machine-ingress.yaml` HAProxy frontends                                      |
| **TURN UDP**        | regional UDP LB                  | 3478, 5349, 49152–50175                                                      | live-view relay, media                                                            | same file, `:2-28`                                                                      |

### The confusion to stop repeating

**The camera door and the ingest API door are different doors for different machines.**

- **Machine ingress** = the _connector_ pushing **video** (RTSP/RTSPS) and holding its **MQTT**
  control channel. Nothing HTTP. Nothing from a vendor.
- **Ingest API** = an _external AI service_ (or a connector's HTTP calls) over **HTTPS with a
  client certificate**. No video ever crosses it.

An alert produced by a vendor's AI arrives on the **Ingest API** door. Saying "turn off the
camera door and you lose alerts" is wrong: you lose the connector's control channel and any
hub-side recording, but a `direct`-mode AI pipeline keeps producing alerts through a different
door entirely.

---

## 3. The counting rule — every address plan in this programme was written against the wrong unit

**Google's in-use address quota counts FORWARDING RULES, not addresses.** `verified` by the
owner's own measurements, 2026-08-10:

```
regional asia-south1:  IN_USE_ADDRESSES  limit 4  usage 0.0   <- counts nothing here
                       STATIC_ADDRESSES  limit 8  usage 2.0
3 regional forwarding rules all on ONE address (34.47.148.169)
global in-use meter: 4

Control experiment: deleting an idle reserved address dropped the STATIC meter 2 -> 1
within a minute, while the in-use meter never moved. The meters are live; the in-use
meter simply does not count idle addresses.

Earlier per-minute log: 14:06 -> 3, 14:07 -> 4, at 14:07:13 a FORWARDING RULE was created.
```

1 global rule (website) + 3 regional rules on the shared media IP = **4**. Fully accounted for.

### Two consequences, both load-bearing

1. **There is no phantom address, no Google bug, and no support case.** Any owner item saying
   otherwise is withdrawn.
2. **Sharing one IP across several services saves NOTHING on this quota.** The fixed-four-IP
   design was built on the assumption that consolidating onto one address bought headroom. It
   does not. **Every address budget in this programme must be re-expressed in forwarding
   rules.**

### The budget, honestly

The unconsolidated design needed website, ingest API, machine ingress, TURN TCP, TURN UDP =
**5**. The limit is **4**. **That design never fitted, and a rebuild changed nothing.** Merge A
below is now the declared staging layout: TURN TCP shares the machine-ingress forwarding rule,
so the cell uses four rules.

---

## 4. Getting inside the limit without asking Google for anything

The owner has ruled out a quota increase. Two merges are available; the hard constraint is that
**GCP cannot put TCP and UDP through one forwarding rule**, so TURN UDP always stands alone.

**Merge A — fold TURN TCP into machine ingress (implemented).** Both are TCP LoadBalancer Services on the
same address, separate only because they select different pods. The machine-ingress pod is
**HAProxy and already demuxes by port** (8554 / 8555 / 8883 → different backends). Add
frontends for 3478 and 5349 pointing at the coturn Service, publish those ports on the
machine-ingress Service, delete the `turn-tcp` Service. **5 → 4 doors.**

### Merge A deployment invariant

Moving the ports between Services cannot be a one-revision rename on GKE Dataplane V2. Helm
creates or updates resources before it deletes resources omitted by the new revision. During a
one-step move, Cilium therefore sees both Services claim the same public address and TCP
3478/5349, rejects the new front end as already owned, and does not necessarily retry after Helm
deletes the old Service. The cloud forwarding rule, firewall, HAProxy configuration, and backend
health can all look correct while clients still get `connection refused` because the node service
map has no TCP 3478/5349 entry.

The canonical Runtime deployment makes this permanent and reproducible:

1. render the final chart and prove that exactly one Service owns both TURN TCP ports;
2. when the deployed Helm manifest still assigns them to the standalone `turn-tcp` Service,
   publish an intermediate Helm revision in which neither Service owns them, verify that state,
   and wait for the old ownership to disappear;
3. publish the final Helm revision that assigns both ports to `machine-ingress-public`;
4. stamp that Service with the Runtime run ID so Dataplane V2 receives a fresh reconciliation
   event even when repairing a cell that already passed through the bad one-step migration.

Every state change above is made by the canonical staging wrapper through Helm. This chart-only
repair does not rebuild application images or recreate cloud infrastructure. Acceptance still
requires external TURN allocations on TCP 3478 and TLS 5349 plus media carried through the relay;
a successful socket connect alone is not closure.

**Merge B — fold the ingest API onto the same TCP door.** HAProxy already terminates mutual TLS
on 8555. Add an HTTPS frontend with `verify required` that proxies `/ingest-api`,
`/connector-api` and the two bootstrap paths to the gateway, and retire the global ingest LB.
**4 → 3 doors, one spare.**

| After | Door                    | Carries                                        |
| ----- | ----------------------- | ---------------------------------------------- |
| 1     | Website (global HTTPS)  | every customer browser and phone               |
| 2     | One TCP front (HAProxy) | connector video + MQTT + TURN TCP + ingest API |
| 3     | TURN UDP                | relay media                                    |
| 4     | **spare**               |                                                |

**Merge B's trade-off, stated rather than hidden:** the ingest API stops being globally
anycast and loses the global edge's Cloud Armor policy. Its callers are machines — AI vendors
and connector boxes — not latency-sensitive humans, so this is usually the right trade. It is
an owner-visible design decision, not a silent optimisation.

### Merge A rollback order

After the ingest HTTPS rule has been created, **never roll Helm back first**. The old release
recreates the standalone TURN TCP LoadBalancer while browser HTTPS, machine ingress, TURN UDP,
and ingest HTTPS already consume all four available forwarding-rule slots. That rollback can
strand TURN TCP with a fifth consumer that GCP refuses to create.

Rollback is two reviewed declarative changes through the canonical staging wrapper:

1. set staging's `edge_enable_ingest_edge` Terraform input to `false`, save and review the Edge
   plan, apply that exact plan, and wait until the ingest forwarding rule is absent and quota
   usage is observably back below the limit;
2. only then revert the staging Helm/profile consolidation, run the Runtime phase, and prove the
   restored standalone TURN TCP listener.

Before Edge has been applied, only step 2 is needed. Do not use direct Kubernetes mutation, an
ad-hoc cloud delete, or an unsaved Terraform apply for either rollback.

**Neither merge may ship on reasoning alone.** Required proof before merging A: TURN over TCP
still allocates a relay and carries media through the extra HAProxy hop (coturn advertises the
shared VIP via `external-ip`; a proxy in front can break that). Required before B: strict mTLS
behaviour is identical at HAProxy and at the Google edge — same client-CA, same rejection of a
missing or wrong certificate, with the negative proof run.

---

## 5. Direct peer-to-peer video and IP exposure — the security position

The owner asked why exposing an address in a browser is treated as a risk when `nslookup`
reveals an address for every domain on the internet. **The owner is right, and the earlier
framing was overcautious.** The honest position:

- **An IP address is not a secret and never has been.** Security is what answers on it, not
  whether it is known. Every public service publishes one.
- **The connector refuses unauthenticated callers.** `verified` by measurement against the
  shipped MediaMTX binary (task log 2026-08-04): a wrong or absent ticket is refused **401
  before the SDP is parsed**. Knowing the address buys an attacker nothing.
- **What is actually revealed is the CUSTOMER'S premises address, to a viewer who is already
  authenticated to that customer's own cameras** — normally their own staff. That is the same
  exposure every video call creates between its two parties. It is a privacy fact, not a
  vulnerability in us.
- **Firewalls apply normally.** And today the connector advertises only its tailnet address as
  a candidate, so it is not publicly reachable at all — direct P2P is tailnet-peer-only until
  the hub supplies STUN/TURN candidates for it.
- **Where it genuinely matters:** a tenant whose viewers should not learn a site's network
  location — a monitoring vendor, a cash-room camera. That is a **per-tenant relay-only policy
  flag**, not an argument against the architecture.

**Rule:** do not describe direct peer-to-peer as a security risk in owner-facing material. Say
what is true — it reveals the customer's premises address to an authenticated viewer of that
customer's own cameras, and a relay-only policy exists for tenants who do not want that.

---

## 6. Binding rules this document adds

1. **Read this file before any work that touches media flow, ingress, load balancers, addresses
   or quotas.** It is cheap; reconstructing the model from memory has now cost two sessions.
2. **Express every network budget in forwarding rules.** "We need N IP addresses" is a
   meaningless sentence in this project. Say "N doors".
3. **Never describe the product's behaviour to the owner from memory.** Cite the flow number in
   §1 or measure it. The owner knows this product better than any session does; a confident
   wrong description of their own product is the fastest way to destroy their trust in
   everything else in the report.
4. **Do not conflate the camera door and the ingest API door.** They serve different machines
   with different credentials over different protocols.
5. **Observed behaviour on a live site is not evidence of the design** while sites run the old
   always-publish connector build.
