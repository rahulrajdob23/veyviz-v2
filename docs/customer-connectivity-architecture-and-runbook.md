# Customer Connectivity Architecture and Runbook

This document explains how Veyviz should connect customer camera sites to Hub, why the recommended approach is a dual-mode strategy, and exactly how to make each mode functional.

It is written for engineering, operations, and product teams. It is intentionally detailed from high-level architecture down to concrete setup steps.

## 1. Executive summary

Veyviz should support two official connectivity modes:

1. `Recommended / self-serve`: `Veyviz Site Connector + Tailscale`
2. `Enterprise / managed`: `Bring Your Own VPN (IPsec/Ray Edge/etc.) + Veyviz Cloud VPN on our side`

This is the right product decision because customer environments vary widely:

- Individuals and small businesses usually cannot configure site-to-site VPNs correctly or quickly.
- Enterprises often require private network connectivity using their own gateway, firewall, or SD-WAN appliance.
- Veyviz should not force all customers into a single networking model.

The recommended default is:

- Use a customer-side connector machine that pulls RTSP locally from the DVR/NVR.
- Have that connector publish RTSP to Hub MediaMTX over a private path.
- Keep RTSP ingest private instead of exposing `8554` to the public internet.

## 2. What the current product does today

### 2.1 Customer-side agent behavior

The current customer-side software is the `camera-agent` in:

- `D:\AcumenBridge\Repo\Veyviz-app\camera-agent\main.py`

Current behavior from code:

- Loads camera definitions from `cameras.json` on Windows or environment variables as fallback.
- Pulls local SD/HD RTSP streams from the DVR/NVR.
- Republishes those streams to the upstream RTSP destination configured by `RTSP_PUBLISH_BASE`.
- Publishes state over MQTT using `MQTT_URI`.
- Supports optional MQTT TLS and client certificates, but does not implement CSR enrollment itself.

Important implication:

- The customer-side connector is already the right technical boundary for network onboarding.
- It is the thing that should join Tailscale or live behind the customer VPN.
- It is also the thing that can keep pulling locally from the DVR when direct cloud-to-DVR routing is difficult.

### 2.2 Hub-side MediaMTX behavior

Current MediaMTX config is in:

- `D:\AcumenBridge\Repo\Veyviz-app\hub_dashboard\mediamtx.yml`
- `D:\AcumenBridge\Repo\Veyviz-app\hub_dashboard\docker-compose.vm.yml`

Current committed Docker mapping binds MediaMTX to localhost:

- `127.0.0.1:8554:8554/tcp`
- `127.0.0.1:8888:8888/tcp`
- `127.0.0.1:8889:8889/tcp`
- `127.0.0.1:8000:8000/udp`

That means the committed configuration already expresses a good security intent:

- MediaMTX should not be directly reachable from arbitrary external hosts.

However, live runtime checks previously showed that the deployed VM was actually listening on `0.0.0.0:8554`, which means production behavior may differ from the committed file.

### 2.3 Current security posture problem

The earlier VM deployment guide still described opening `8554` publicly:

- `docs/deploy-vm.md`

For a long-term production design, that should not remain the default ingest posture.

Public RTSP ingest with only username/password:

- increases attack surface
- makes brute-force and credential leakage more dangerous
- complicates compliance and audit narratives

## 3. Terms and mental model

### 3.1 Connector

`Connector` means the customer-premise machine running Veyviz software.

Examples:

- Raspberry Pi
- mini PC
- Windows box

The connector is not the DVR itself.

The connector:

- can read RTSP locally from the DVR/NVR
- can publish RTSP upstream to Hub
- can publish telemetry, state, and health to Veyviz
- can join Tailscale or sit behind a customer VPN

### 3.2 Push vs pull

There are two distinct models:

- `Push`: connector pulls from local DVR and pushes RTSP to Hub MediaMTX
- `Pull`: cloud reaches back through a private network and pulls RTSP from DVR or connector

Both are possible, but they are not equally easy.

### 3.3 Tailnet

A `tailnet` is a private Tailscale network.

If Veyviz creates one company-controlled Tailscale network, then:

- Hub VM is a tailnet device
- customer connector is a tailnet device
- Veyviz support devices can be tailnet devices if allowed

Tailscale gives each device:

- a private Tailscale IP, commonly `100.x.y.z`
- a MagicDNS hostname

### 3.4 Tags and auth keys

Tailscale tags let us define machine roles such as:

- `tag:hub`
- `tag:site`
- `tag:site-customer-123`

An auth key is a join credential for adding a device to the tailnet.

We should not rely on long-lived reusable keys stored manually at customer sites.

The right product flow is:

- backend creates a short-lived auth key
- auth key is scoped to a specific tag
- customer installer uses that key once

Official sources used for this document:

- Tailscale auth keys: <https://tailscale.com/docs/features/access-control/auth-keys>
- Tailscale tags: <https://tailscale.com/docs/features/tags>
- Tailscale secure auth-key handling: <https://tailscale.com/docs/features/access-control/auth-keys/how-to/secure-auth-keys>

## 4. Final product recommendation

### 4.1 Mode A: Recommended self-serve mode

`Veyviz Site Connector + Tailscale`

Use this for:

- individuals
- SMB customers
- customers behind NAT/CGNAT
- customers who need the fastest onboarding

Primary traffic model:

- connector pulls RTSP locally from DVR
- connector publishes RTSP to Hub over Tailscale

This should be the default path offered after payment.

### 4.2 Mode B: Enterprise managed mode

`Bring Your Own VPN + Veyviz Cloud VPN`

Use this for:

- enterprises with firewall / network teams
- customers using Ray Edge, Fortigate, Palo Alto, Cisco, or other VPN appliances
- customers who do not want a VPN SaaS agent on site

Primary traffic model:

- push over VPN, or
- direct pull over VPN when customer network design makes it safe and workable

### 4.3 Why not choose only one mode

Only Tailscale:

- fastest to deploy
- best self-serve story
- but adds a third-party network control plane into scope

Only Cloud VPN / IPsec:

- cleaner enterprise compliance story
- but much harder customer onboarding

Therefore product should support both.

## 5. Security and compliance implications

### 5.1 Tailscale mode

Strengths:

- private connectivity without exposing RTSP ingest publicly
- strong device identity
- fine-grained ACLs and tags
- easy onboarding behind NAT

Tradeoffs:

- adds Tailscale as a vendor in compliance scope
- requires vendor review, DPA, subprocessor review, incident process review

### 5.2 Cloud VPN / enterprise VPN mode

Strengths:

- keeps more of the control boundary within the customer network and cloud provider boundary
- easier compliance narrative for enterprise procurement
- compatible with existing customer appliances

Tradeoffs:

- onboarding is slower
- requires routing and firewall correctness
- depends on customer network team involvement

### 5.3 Device identity vs RTSP security

Important distinction:

- RTSP video transport does not itself require CSR/mTLS in the current design.
- Device identity still matters for the connector’s control and telemetry channels.

Meaning:

- DVR to connector RTSP can remain normal RTSP inside the customer LAN.
- Connector to Hub video path should be private and authenticated.
- Connector to MQTT/API should still have strong device identity, ideally mTLS or equivalent signed enrollment in the long run.

## 6. Architectural constraints and caveats

### 6.1 Overlapping customer subnets

This is the biggest design trap.

Many customers use the same LAN ranges:

- `192.168.1.0/24`
- `192.168.0.0/24`
- `10.0.0.0/24`

If Veyviz tries to route many customer LANs directly into one shared cloud network, routes can collide.

Implication:

- direct cloud-to-DVR pull is easy for a single customer proof of concept
- direct cloud-to-DVR pull becomes harder at scale on a shared Hub

Therefore:

- self-serve mode should default to local pull on the connector and push to Hub
- enterprise direct pull should be offered only when routing/isolation is designed correctly

### 6.2 Shared Hub and tailnet isolation

If `hub.veyviz.com` is a shared Hub VM, it cannot belong to separate customer tailnets.

Therefore the correct Tailscale model is:

- one Veyviz-controlled tailnet
- tags and ACLs isolate customer connectors from each other

## 7. Mode A runbook: Veyviz Site Connector + Tailscale

### 7.1 What this mode should do

Goal:

- customer downloads connector after payment
- connector joins Veyviz tailnet
- connector publishes private RTSP to Hub
- Hub accepts ingest only from tailnet devices

### 7.2 Components

Hub side:

- Ubuntu VM in GCP
- Docker Compose stack
- MediaMTX bound to localhost
- Tailscale client on host OS

Customer side:

- Connector machine
- Tailscale client on host OS
- `camera-agent`
- local reachability to DVR/NVR RTSP URLs

Control plane:

- backend service that generates short-lived auth keys using the Tailscale API or OAuth client flow

Official references used here:

- Tailscale OAuth clients: <https://tailscale.com/docs/features/oauth-clients>
- Tailscale Serve TCP forwarding: <https://tailscale.com/docs/reference/tailscale-cli/serve>

### 7.3 Hub-side setup steps

#### Step A1: Create or prepare the Veyviz tailnet

What to do:

- create one Veyviz-controlled Tailscale tenant
- enable MagicDNS
- define tags in the tailnet policy

Recommended tags:

- `tag:hub`
- `tag:site`
- `tag:site-installer`
- `tag:support`

Why:

- `tag:hub` identifies the production Hub node
- `tag:site` identifies site connectors
- `tag:support` can be used later for restricted support access

#### Step A2: Define tag ownership and ACLs

Example policy intent:

- only `tag:site` devices can reach `tag:hub` on `tcp:8554`
- support users may reach connectors only if explicitly needed
- site connectors must not talk to each other

Example ACL intent:

- allow `tag:site` -> `tag:hub:8554`
- optionally allow `tag:support` -> `tag:site:*`
- deny `tag:site` -> `tag:site:*`

Why:

- isolates customer sites from each other
- limits blast radius if one connector is compromised

#### Step A3: Install Tailscale on the Hub VM

On the Hub host OS:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
```

Then join using an auth key that applies `tag:hub`:

```bash
sudo tailscale up --auth-key=TSKEY_HUB --advertise-tags=tag:hub
```

What this does:

- installs the Tailscale daemon
- registers the Hub VM as a node in the Veyviz tailnet
- assigns the `tag:hub` role

Why:

- Hub needs a private identity and private address that connectors can reach

#### Step A4: Keep MediaMTX local-only

Keep Docker port mapping on localhost for MediaMTX:

- `127.0.0.1:8554:8554/tcp`

Why:

- MediaMTX should not directly accept traffic from the internet or random LAN peers

#### Step A5: Expose MediaMTX to the tailnet only

Use Tailscale TCP forwarding on the Hub host:

```bash
sudo tailscale serve --tcp=8554 tcp://localhost:8554
```

What this does:

- Tailscale listens on the Hub node’s private tailnet address on port `8554`
- traffic is forwarded internally to `127.0.0.1:8554`

Result:

- tailnet devices can reach Hub ingest
- public internet still cannot

#### Step A6: Close public RTSP ingest

In GCP firewall:

- remove public ingress for `tcp:8554`

Keep only public ports that must remain public for the product, such as:

- `80`
- `443`
- any WebRTC or TURN ports genuinely required by browser playback

Why:

- RTSP ingest is an infrastructure path, not a public browsing surface

#### Step A7: Validate Hub

Checks:

```bash
tailscale status
tailscale ip -4
tailscale serve status
ss -lntp | grep 8554
```

Expected:

- Tailscale connected
- Hub has a `100.x` tailnet IP
- Tailscale serve shows forwarding on `8554`
- local MediaMTX still bound on localhost

### 7.4 Customer-side setup steps

#### Step A8: Prepare connector package

The customer package should contain:

- connector installer
- `camera-agent`
- ffmpeg dependencies
- server-side config template
- a one-time enrollment mechanism

For Linux/RPi:

- install Tailscale
- install camera-agent
- install ffmpeg

For Windows:

- install Tailscale client
- install the packaged Windows connector
- use `server.env` and `cameras.json` flow already supported by `camera-agent`

#### Step A9: Generate a short-lived site auth key

This should be done by the backend after payment or site provisioning.

Recommended flow:

- backend holds a Tailscale OAuth client with permission to create auth keys
- backend requests a short-lived auth key tagged for that customer or site
- installer consumes the key once

Why not a long-lived shared key:

- high leakage risk
- poor auditability
- hard to revoke per site

#### Step A10: Join connector to tailnet

On Linux:

```bash
sudo tailscale up --auth-key=TSKEY_SITE --advertise-tags=tag:site
```

If customer/site-specific tags are used:

```bash
sudo tailscale up --auth-key=TSKEY_SITE_123 --advertise-tags=tag:site,tag:site-customer-123
```

What this does:

- adds the connector into the Veyviz private network
- gives it the permissions defined by ACL

#### Step A11: Configure camera-agent to publish to the Hub tailnet address

Set:

```env
RTSP_PUBLISH_BASE=rtsp://hub-prod.tailnet-name.ts.net:8554
```

or use the Hub’s Tailscale IP:

```env
RTSP_PUBLISH_BASE=rtsp://100.81.22.14:8554
```

Recommended:

- use MagicDNS hostname, not raw IP
- do not hardcode static `publisher` credentials in new connector deployments

Why:

- easier to rotate or replace nodes
- easier to read and support

#### Step A12: Configure per-camera inputs

Example:

```env
SD_RTSP_SOURCE=rtsp://admin:password@192.168.1.4:554/Streaming/channels/102
HD_RTSP_SOURCE=rtsp://admin:password@192.168.1.4:554/Streaming/channels/101
SD_PUBLISH_PATH=agents/site-01/cam-01/sd
HD_PUBLISH_PATH=agents/site-01/cam-01/hd_source
```

Meaning:

- connector pulls SD and HD locally from DVR `192.168.1.4`
- connector publishes SD and HD upstream into MediaMTX

#### Step A13: Start connector services

Start the connector process or per-camera compose jobs.

Expected result:

- connector reaches Hub privately over Tailscale
- MediaMTX logs show publisher connection

### 7.5 Optional Tailscale subnet routing for direct pull

This is not the default self-serve recommendation, but it is possible.

On the connector:

```bash
sudo tailscale set --advertise-routes=192.168.1.0/24
```

Then approve the route in the Tailscale admin console.

Important warning:

- do not make this the default for all customers on a shared Hub
- overlapping customer subnets will cause routing complexity

Use only when:

- the customer subnet is known and unique enough for your deployment model, or
- the puller is isolated per customer

Official reference:

- Tailscale subnet routers: <https://tailscale.com/kb/1019/subnets>

### 7.6 Tailscale verification checklist

Hub:

- `tailscale status` shows connected
- `tailscale serve status` shows `8554` forwarder
- `ss -lntp | grep 8554` shows MediaMTX on localhost, not public

Connector:

- `tailscale status` shows connected
- `tailscale ping hub-prod.tailnet-name.ts.net` succeeds
- connector can open TCP `8554` to Hub tailnet address

Application:

- MediaMTX logs show site publishers connecting
- web playback works through the existing Hub playback path

## 8. Mode B runbook: Bring Your Own VPN + Veyviz Cloud VPN

### 8.1 What this mode should do

Goal:

- customer uses Ray Edge, firewall, SD-WAN, or IPsec-capable gateway
- customer and Veyviz establish private site-to-cloud connectivity
- RTSP flows privately over that VPN

This is the enterprise option.

### 8.2 Important design choice

There are two sub-patterns:

1. `Enterprise push over VPN`
2. `Enterprise pull over VPN`

Recommended enterprise default:

- start with `push over VPN`

Why:

- customer connector only needs to reach Hub private IP
- avoids many overlapping-subnet problems

Use `pull over VPN` only when:

- customer networking is mature
- customer provides clean subnet information
- Veyviz has a routing design that avoids cross-customer conflicts

### 8.3 Objects in GCP and what they mean

#### Cloud VPN gateway

The cloud-side VPN endpoint.

Think of it as:

- the VPN front door in GCP

It has external IPs that the customer gateway connects to.

#### Tunnel

The encrypted path between:

- one side of the GCP VPN gateway
- one side of the customer gateway

Think of it as:

- the secure pipe

#### Cloud Router

The component that exchanges routing information with the peer gateway, usually using BGP.

Think of it as:

- the routing control brain

#### Routes

Rules telling traffic where to go.

Example:

- traffic to customer subnet `192.168.1.0/24` should go through the VPN tunnel

#### Firewall rules

Rules allowing or denying traffic even after routing is present.

Example:

- allow `192.168.1.0/24` to `10.160.0.2:8554/tcp`

Official references used here:

- Cloud VPN overview: <https://docs.cloud.google.com/network-connectivity/docs/vpn/concepts/overview>
- HA VPN creation: <https://docs.cloud.google.com/network-connectivity/docs/vpn/how-to/creating-ha-vpn>
- Peer gateway configuration: <https://docs.cloud.google.com/network-connectivity/docs/vpn/how-to/configuring-peer-gateway>

### 8.4 What information Veyviz must collect from enterprise customer

Before provisioning, collect:

- customer gateway type: Ray Edge / Fortigate / Cisco / Palo Alto / other
- customer public VPN peer IP(s)
- customer site subnet(s), example `192.168.1.0/24`
- whether model is `push over VPN` or `pull over VPN`
- whether BGP is supported or static routing only
- contact details for customer network admin
- ports/protocols customer will allow

### 8.5 GCP-side setup steps

#### Step B1: Define Veyviz cloud subnet and endpoint

Example:

- Hub VM private IP: `10.160.0.2`
- VPC subnet: `10.160.0.0/20`

This is what customer will need to route to.

#### Step B2: Create HA VPN gateway

In the same region/VPC as the Hub deployment:

- create HA VPN gateway
- note the public gateway IP(s)

#### Step B3: Create Cloud Router

Create Cloud Router attached to the same VPC and region.

Why:

- this is used for dynamic route exchange using BGP

#### Step B4: Create tunnels

For HA VPN:

- create tunnel 1
- create tunnel 2

Each tunnel uses:

- peer gateway interface
- shared secret
- IKE settings

#### Step B5: Configure BGP sessions

If the customer gateway supports dynamic routing:

- configure BGP session for each tunnel

Why:

- routes are learned automatically
- easier to maintain than manual route updates

#### Step B6: Configure GCP firewall rules

For enterprise push over VPN:

- allow source customer subnet to Hub private IP on `tcp:8554`

Example:

- source: `192.168.1.0/24`
- destination: `10.160.0.2`
- protocol/port: `tcp:8554`

For direct pull over VPN:

- allow cloud puller or relevant VPC subnet to reach DVR or connector RTSP ports on the customer side

#### Step B7: Remove public RTSP ingest if VPN becomes the enforced path

If the customer uses VPN mode:

- public `8554` should not be required for that customer path

### 8.6 Customer-side setup steps

#### Step B8: Configure peer gateway

Customer configures Ray Edge or another gateway with:

- Veyviz Cloud VPN public IP(s)
- PSK
- IKE parameters
- route targets

#### Step B9: Configure routes

Customer must route Veyviz cloud subnet(s) into the tunnel.

Example:

- destination `10.160.0.0/20` via VPN

If using direct pull, Veyviz must also know how to reach the customer subnet:

- destination `192.168.1.0/24` via VPN

#### Step B10: Configure customer firewall

For push over VPN:

- allow connector IP or site subnet to `10.160.0.2:8554/tcp`

For pull over VPN:

- allow Veyviz cloud IP/subnet to DVR IP on `554/tcp`

Example:

- allow source `10.160.0.0/20` to destination `192.168.1.4:554/tcp`

### 8.7 Example IKE / PSK explanation

#### PSK

A pre-shared key is a long random secret configured on both sides.

Example:

```text
veyviz-prod-customer-123-9Kj2m8R4s7Qp1Xc6N0fD
```

Both sides must use exactly the same PSK.

#### Certificates

Some peer gateways support certificate-based IPsec authentication.

This means:

- each gateway presents a certificate
- each side verifies the other

For GCP Cloud VPN specifically, Google documents PSK-based tunnel authentication for Cloud VPN tunnel creation.

#### IKE parameters

These are the settings the two VPN peers use to agree on encryption.

Examples:

- IKE version: `IKEv2`
- encryption: `AES-256`
- integrity: `SHA-256`
- DH group: `14`
- lifetime: vendor-specific agreed value

If these do not match, tunnel establishment fails.

### 8.8 Enterprise verification checklist

VPN level:

- tunnel status shows up on both sides
- BGP or route exchange is healthy

Routing level:

- customer connector can reach Hub private IP on `8554`, or
- cloud puller can reach DVR RTSP IP on `554`

Firewall level:

- traffic is allowed only for required flows

Application level:

- connector publishes streams successfully, or
- cloud puller opens RTSP successfully

## 9. Product and backend work required

### 9.1 For Tailscale self-serve mode

Backend work required:

- store site/customer identity
- create or rotate short-lived Tailscale auth keys
- tag devices correctly
- revoke or disable connectors when customer is deprovisioned

Portal/UI work required:

- customer chooses connectivity mode
- for self-serve, portal shows download/install instructions
- portal can regenerate enrollment package if needed

Installer work required:

- install Tailscale if absent
- enroll connector with one-time key
- write `server.env`
- write connector-specific Hub/Tailscale publish destination

### 9.2 For enterprise VPN mode

Portal/UI work required:

- customer chooses enterprise VPN mode
- portal collects:
  - peer gateway type
  - peer public IP(s)
  - site subnet(s)
  - push or pull mode
  - contact information

Ops work required:

- provision Cloud VPN
- provide Veyviz VPN endpoint values to customer
- review connectivity tests with customer network team

## 10. What can be automated vs what must be done manually

### 10.1 What Codex can do in this repo

I can do the following:

- update deployment docs
- add product decision docs
- add sample configuration templates
- add scripts for connector setup
- add backend support for storing connectivity mode selection
- add code that generates or records enrollment artifacts
- add Terraform or `gcloud` command templates for Cloud VPN
- add Tailscale policy file examples and operational scripts

### 10.2 What Codex cannot do alone

I cannot do these without access/credentials:

- create or administer your Tailscale tenant
- provision real GCP Cloud VPN resources in your project
- change your live firewall rules
- change your production DNS
- test against a real customer gateway

### 10.3 What a human with platform access must do

Someone with admin access must:

- approve or create the tailnet
- create OAuth clients / API tokens in Tailscale
- provision GCP VPN resources
- update firewall rules
- run live acceptance tests against customer sites

## 11. Recommended implementation sequence

### Phase 1: Secure the existing RTSP ingest model

- align production and committed Compose behavior
- stop publicly exposing `8554`
- validate localhost-only MediaMTX behavior

### Phase 2: Build Tailscale self-serve mode

- create Tailscale tenant and ACL/tag design
- add backend support for generating short-lived site auth keys
- create connector install flow
- test end-to-end RPi publish over Tailscale

### Phase 3: Build enterprise VPN onboarding

- define customer questionnaire fields
- create Cloud VPN runbook / templates
- create customer-facing instructions for push over VPN
- add direct pull over VPN only after subnet-isolation decisions are made

## 12. Recommended final stance

Recommended product posture:

- default mode: `connector local-pull + private push to Hub over Tailscale`
- enterprise mode: `customer VPN / Ray Edge / Cloud VPN`
- advanced pull mode: only where network isolation and routing design support it safely

Recommended security posture:

- keep RTSP ingest private
- do not expose `8554` publicly by default
- use strong identity for connector control/telemetry channels

Recommended compliance posture:

- if Tailscale is used, treat it as an in-scope vendor
- if enterprise VPN is used, keep Cloud VPN design standardized and auditable

## 13. Immediate next steps

To make this functional, the next practical work items are:

1. Decide whether the first production milestone is:
   - `Tailscale self-serve only`, or
   - `Tailscale self-serve + enterprise questionnaire`
2. Align the deployed Hub networking with the intended localhost-only MediaMTX design.
3. Add a new backend capability for site connectivity mode and enrollment artifact generation.
4. Prepare either:
   - Tailscale tenant policy and installer flow, or
   - GCP Cloud VPN automation templates, or
   - both

## 14. Source references

- Tailscale auth keys: <https://tailscale.com/docs/features/access-control/auth-keys>
- Tailscale tags: <https://tailscale.com/docs/features/tags>
- Tailscale secure auth-key handling: <https://tailscale.com/docs/features/access-control/auth-keys/how-to/secure-auth-keys>
- Tailscale OAuth clients: <https://tailscale.com/docs/features/oauth-clients>
- Tailscale subnet routers: <https://tailscale.com/kb/1019/subnets>
- Tailscale serve TCP forwarding: <https://tailscale.com/docs/reference/tailscale-cli/serve>
- Google Cloud VPN overview: <https://docs.cloud.google.com/network-connectivity/docs/vpn/concepts/overview>
- Google HA VPN setup: <https://docs.cloud.google.com/network-connectivity/docs/vpn/how-to/creating-ha-vpn>
- Google peer gateway configuration: <https://docs.cloud.google.com/network-connectivity/docs/vpn/how-to/configuring-peer-gateway>
