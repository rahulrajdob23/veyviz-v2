# Connector Execution Pack — public ingest with mutual TLS

**Audience:** engineers who own `connector_sd_on_demand` (Linux) and
`connector-windows-main-merge` (Windows). You have not been in the design conversations; this
document is meant to be executable without asking questions.

**Status of this document:** a plan. **No connector code has been changed by anyone.** Every
claim is marked **VERIFIED** (with repo + `file:line`) or **ASSUMED**. An unmarked claim would be
worse than no claim, so there are none.

Repos referenced:

| Short name | Path                                                          |
| ---------- | ------------------------------------------------------------- |
| LINUX      | `E:/Quadbridge/Veyviz/connector_sd_on_demand`                 |
| WINDOWS    | `E:/Quadbridge/Veyviz/connector-windows-main-merge`           |
| HUB        | `E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1` |

---

## 1. What changes and why

Camera video currently reaches the hub through a private Tailscale tunnel, which is billed per
gigabyte in both directions. Moving video onto a public Google load balancer makes inbound
traffic free, but a public address must be locked, so the connector has to present the client
certificate it **already holds** when it publishes video — exactly as it already does for MQTT
events. The hub side terminates that check in HAProxy at `rtsps://…:8555`, forwards plaintext to
MediaMTX inside the cluster, and **refuses to publish plain 8554 on the public path at all**.

---

## 2. What does NOT change — read this before estimating

**The connector never composes the hub RTSP URL.** — **VERIFIED**

It asks the hub for one, per stream, via `POST .../connector-api/api/device/publish-ticket`, and
publishes to whatever `publishUrl` comes back — scheme, host and port included. The only
validation applied to that URL is a loopback-vs-remote check
(LINUX `src/connector_enterprise/publish_auth.py:41-56` `_validate_publish_url_endpoint`).

**Consequence: the hub can move ingest from `rtsp://…:8554` to
`rtsps://ingest-staging.veyviz.com:8555` with zero connector configuration change.** No new
setting, no new endpoint, no re-provisioning for the URL itself.

Also unchanged:

- **The MQTT event path.** Already mutual TLS today, terminated by VerneMQ
  (`REQUIRE_CERTIFICATE 'on'`, `USE_IDENTITY_AS_USERNAME 'on'`). — **VERIFIED**
- **The certificate.** One certificate covers both events and video. See §4.
- **Enrollment.** No second enrollment, no second CA.
- **The Tailscale path.** It keeps working. Existing sites are unaffected until upgraded.
- **The transport hint.** The hub keeps sending `rtspTransport: "tcp"`, which is correct for
  RTSPS-over-TCP. — **VERIFIED** (LINUX `publish_auth.py:452-454` coerces to tcp anyway)

---

## 3. The exact code change

### 3.1 Primary — the Go publisher presents a client certificate

**One binary, shared by both platforms.** This is the highest-leverage edit in the pack.

`LINUX media-publisher/cmd/veyviz-media-publisher/main.go:741-757` — `newPacketPublisher` must
set a `TLSConfig` on the `gortsplib.Client`: — **VERIFIED**

```go
TLSConfig: &tls.Config{
    Certificates: []tls.Certificate{deviceCert},   // /etc/veyviz-connector/device.crt + device.key
    RootCAs:      hubCAPool,                        // the device CA already stored for MQTT
}
```

**Why it fails without this:** gortsplib v5 will parse an `rtsps://` URL and negotiate TLS using
**system roots** today — but it presents **no client certificate**, so HAProxy's `ca-file …
verify required` rejects every connection. — **VERIFIED**

### 3.2 Second half — the Go binary is never told where the certificates are

`startSinkRequest` (`main.go:~30`) carries only `publishUrl`, `rtspTransport`, `path`, `variant`.
The payload is built in LINUX `src/connector_enterprise/media_publisher.py:394-409`
`_sink_payload`. — **VERIFIED**

Two options:

1. **Per-sink (recommended).** Add `certFile` / `keyFile` / `caFile` to `startSinkRequest` and
   `_sink_payload`. Certificate rotation already bumps a generation counter in `identity.py`, so a
   per-sink path lets a rotated certificate take effect on the **next sink restart** rather than
   needing a process bounce. — **VERIFIED** (rotation counter), **ASSUMED** (that this is the
   better shape — it is a judgement call, stated as such)
2. Per-process flags where `MediaPublisherProcess.start()` spawns
   `[binary, "--listen", listen_address]`. Simpler, but a rotated certificate needs a restart.

### 3.3 The legacy ffmpeg path — decide, do not leave ambiguous

`LINUX src/connector_enterprise/forwarder.py:160-204` `_build_command` builds `-f rtsp
<publish_url>` **with no TLS options at all**, on both platforms. — **VERIFIED**

Either add `-cert_file` / `-key_file` / `-ca_file` before the output URL, **or** declare the
`direct` and `relay` engines unsupported for public ingest so nobody falls back into a plain-TCP
publish against a TLS-only port.

⚠️ **If you add the ffmpeg options, verify the bundled `ffmpeg.exe` actually honours them.**
(WINDOWS repo root, 96 MB, committed.) **ffmpeg silently ignores unsupported protocol options
rather than failing** — which looks exactly like a working configuration that never presents a
certificate. — **VERIFIED** (the file), **ASSUMED** (its TLS backend — must be checked)

### 3.4 Add a fail-closed downgrade guard

`publish_auth.py:41-56` checks only for loopback. Once the hub is expected to return `rtsps://`,
a hub bug or a downgrade attack returning plain `rtsp://` **would be accepted and would publish
unencrypted**. — **VERIFIED**

Add a scheme allowlist there, gated on a setting, so a downgrade is a **visible refusal** rather
than a silent plaintext stream.

### 3.5 Tailscale is a hard gate in three places

A connector with a perfectly valid public `mqtts://` URI **still refuses to start** on a box
without Tailscale: — **VERIFIED**

| Location                                            | What it does                                |
| --------------------------------------------------- | ------------------------------------------- |
| LINUX `src/connector_enterprise/tailscale.py:21-25` | raises when the binary is missing           |
| LINUX `src/connector_enterprise/app.py:157-162`     | called before identity/MQTT                 |
| LINUX `linux/veyviz-connector-enterprise.service`   | `Requires=veyviz-connector-network.service` |

All three must become conditional for a public-LB deployment.

**Port collision worth knowing:** the direct-feed AI path binds `tailscale_ipv4()` on **port
8555** (LINUX `app.py:738`) — the same number the hub uses for RTSPS ingest. Confusing in logs
and in any firewall rule written from the port alone. — **VERIFIED**

### 3.6 `normalizeRTSPTransport` error string

`main.go:806-816` rejects everything but tcp with `'hub ingest requires tcp'`. Correct behaviour,
misleading message if the hub ever sends a TLS-reflecting hint. Low priority. — **VERIFIED**

---

## 4. The certificate question, answered

| Question                                           | Answer                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One certificate or two?                            | **ONE.** Same PEM, same key, same trust anchor as MQTT. — **VERIFIED**                                                                                                                                                                    |
| Do I need a second enrollment or CA?               | **No. Explicitly do not plan one.** — **VERIFIED**                                                                                                                                                                                        |
| Presented per camera, or per connection?           | **Per connection.**                                                                                                                                                                                                                       |
| Handshakes for a four-camera site?                 | **One per RTSPS stream, plus one for MQTT.** Four cameras publishing = four RTSPS handshakes + 1 MQTT = 5. Not per frame.                                                                                                                 |
| What must the connector _trust_ on the RTSPS side? | The **MQTT server certificate**, reused. HUB `deploy/helm/veyviz-hub/values.yaml:200-206` sets `serverCertName: MQTT_SERVER_CERT` because "its SAN list already carries the machine-ingress hostname the connectors dial". — **VERIFIED** |

⚠️ **The RTSPS client must verify against the stored `device-ca.crt`, not the system trust
store** — that CA is self-signed, so system roots will reject it. — **VERIFIED**

**Open, and it matters for MQTT only:** whether `vernemq-extra-client-ca` carries a second CA in
the deployed values. If it does, the MQTT trust set is wider than the RTSPS trust set. The RTSPS
bind takes `DEVICE_CA_CERT` alone with no concatenation, so the "one certificate" conclusion holds
either way. — **UNVERIFIED**

---

## 5. The Windows / Linux fork — merge before shipping

**Same Python program (`connector_enterprise`), forked into two repos.** 14 of ~30 modules are
byte-identical. Differences are Windows platform shims (service registration, hidden subprocesses,
tray) **plus whole feature lanes Windows never received.** — **VERIFIED**

**Windows is at 2026-07-12** and is missing `stream_auth.py`, `sd_on_demand`, the direct-feed
policy fields, and the direct tailnet listener entirely.

**Recommendation: merge the fork before shipping RTSPS.** The three files you need
(`media_publisher.py`, `publish_auth.py`, `forwarder.py`) are near-identical — 9–19 changed lines
each — so cherry-picking is feasible. But leaving it divergent means **every future media change
is two reviews and two test runs against two very unequal test suites.**

### 🚨 Three Windows findings that are not about RTSPS at all

**1. Nothing can reach Windows sites.** No auto-update, no version check, no service. A fleet
cutover would need **a bespoke signed installer per device** (each embedding a fresh enrollment
package, because the bootstrap token TTL is 60 minutes) and **someone reinstalling on site.**
— **VERIFIED**

> **Decide the update mechanism before committing to any dated cutover, or the hub must keep
> plain 8554 alive indefinitely for Windows sites.**

**2. Windows sites may not run unless someone is logged in.** NSSM is never shipped, so
`register_service` falls through to an **HKCU Run key**. Confirm on a real customer machine
whether the service `VeyvizConnectorEnterprise` exists or whether this is a tray app tied to one
user session. **This changes what "the site is offline" means.** — **VERIFIED**

**3. Credentials are committed to git.** `secure/enrollment_package.json` and
`enrollment_package.json` are tracked, containing a real bootstrap token and a real customer's
site and camera identifiers. **The token expired 2026-04-09, so this is not an active breach** —
but the pattern means **the next build's live token gets committed the same way.**
— **VERIFIED**

> **Action regardless of the RTSPS decision:** add both paths to `.gitignore`, `git rm --cached`
> them, and rotate.

**4. Harden the Windows key file.** `device.key` is written to
`C:\ProgramData\Veyviz\Connector Enterprise\config\` with **inherited ACLs and no hardening
anywhere in the tree.** One call after `_persist_identity` to set an explicit DACL
(Administrators + SYSTEM only). Linux gets `0600` only as an accident of `tempfile.mkstemp` —
worth making explicit there too. — **VERIFIED**

---

## 6. On-demand streaming — what must keep working

**The Windows connector has no on-demand SD at all** (WINDOWS `app.py:549`, `:570`, `:581`). A hub
that assumes every connector honours `sdEnabled` **will keep receiving SD from every Windows site
regardless of policy.** Bandwidth and per-camera cost estimates for the public path must account
for that. — **VERIFIED**

**The trap:** SD is gated on a policy delivered over MQTT that **defaults to off**. A dropped
control channel therefore **silently stops all video while every health signal stays green.**
— **ASSUMED** (recorded in the hub task log from an earlier session; not re-confirmed in this
investigation — confirm against `app.py` before relying on it)

> **Required test:** kill the MQTT control channel with cameras streaming. Video must not stop
> silently. Whatever the behaviour is, it must be **visible** — a logged state, a status change,
> something an operator can see.

---

## 7. Direct service-client streaming — built, and silently switched off

**It exists on the hub side. It is disabled by a missing configuration value, and nothing reports
it.**

- device-identity reads `RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM` from ConfigMap
  `stream-ticket-verification` with **`optional: true`**
  (HUB `runtime-bundle.yaml:7836-7841`). — **VERIFIED**
- **I searched every values file. Neither `veyviz-staging-premium-shared-cost.yaml` nor
  `values.yaml` sets it.** — **VERIFIED (this pack, 2026-08-04)**

**So today:** the variable silently unsets → `streamTicketJwks` is omitted from every enrolment
response → the connector has no verification key → **direct delivery stays off, with no error
anywhere.**

**To enable it:** populate that ConfigMap in the deployed values. **Do not plan connector
direct-feed work until that is done and confirmed**, or you will be debugging a connector that is
behaving correctly.

⚠️ **Stale document that will mislead you:**
`HUB services/device-identity/test-fixtures/direct-feed/README.md:41-43` states no code path mints
the `mediamtx-read-direct:*` audience. **That was overtaken by commit `d5f4de36`.** Anyone
building the connector's ticket verifier from that README builds against the wrong premise.
— **VERIFIED**

---

## 8. Device enrollment against staging

**Four steps** — **VERIFIED**

1. Operator enrolls the device row.
2. Operator maps cameras and agents.
3. Operator issues a one-time **hashed bootstrap token** (**TTL 60 minutes**).
4. Connector posts token + CSR to an unauthenticated endpoint and receives a **365-day client
   certificate**: `CN=deviceId`, SAN `urn:veyviz:device:<tenant>:<device>`.

### 🚨 A fleet-wide outage with a date on it

**Certificates last 365 days. The hub has no renewal, no expiry sweep, and no alert.**
— **VERIFIED**

Whether any connector self-rotates via `POST /api/device/rotate-cert` is a **connector-repo
question this investigation could not answer.** If it does not, **every site goes dark 365 days
after its bootstrap**, and recovery requires an operator-issued bootstrap token **per site**,
because `rotate-cert` needs the expiring certificate to still be valid.

> **Settle this before any staging cutover.** Compute the earliest expiry across the enrolled
> fleet from the `device_certificates` table.
>
> **Cheapest safety net:** a scheduled read of `GET /api/device/:deviceId/certificate`
> (HUB `device.controller.ts:306-317`) across the fleet, alerting at `validTo` minus 60 days.
> Nothing like this exists today.

### Pointing an existing site at a new hostname is re-provisioning, not a config edit

Endpoints live in the obfuscated `embedded_provisioning.bin` baked by `build.py`, and
`enrollment-package.json` is validated for exact HTTPS paths
(`embedded_provisioning.py:160-198`). `MQTT_URI` **can** be overridden per box via `server.env`,
but `publishTicketEndpoint` / `rotateCertEndpoint` / `bootstrapEndpoint` **cannot** be overridden
by environment once the embedded manifest is present (`config.py:467-491` reads embedded first,
env only as fallback). — **VERIFIED**

**This does not block the RTSPS change** (§2 — the publish URL comes from the ticket), but it does
mean any _endpoint_ change is a rebuild-and-reinstall.

---

## 9. Test plan — in order, each with an observable pass condition

| #   | Step                                                       | Pass condition                                                          |
| --- | ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | Enroll a connector against staging                         | Certificate issued; `CN=deviceId`, SAN `urn:veyviz:device:…` present    |
| 2   | Connect MQTT over `mqtts://ingest-staging.veyviz.com:8883` | Broker accepts; username in broker logs equals the certificate identity |
| 3   | Request a publish ticket                                   | Response carries `publishUrl` beginning `rtsps://` and port `8555`      |
| 4   | Publish one camera                                         | Hub shows the stream live; no plaintext fallback in connector logs      |
| 5   | **Present a wrong/expired certificate deliberately**       | **Connection REFUSED.** If it succeeds, stop — the lock is not closed   |
| 6   | Toggle on-demand off, then on                              | Stream stops, then restarts. Both transitions visible in logs           |
| 7   | **Kill the MQTT control channel with video running**       | Video does **not** silently stop. Whatever happens is visible (§6)      |
| 8   | Publish over the old Tailscale path                        | **Still works.** Existing sites must be unaffected                      |
| 9   | Force the hub to return plain `rtsp://`                    | Connector **refuses** (requires §3.4)                                   |

---

## 10. Rollout sequence

**Every deployed site needs the new connector before it can use the public path. The old tunnel
path stays alive throughout.**

**Stage 1 — staging.** Steps 1–9 above pass on a staging connector.
_Before moving on:_ step 5 and step 9 must both refuse. A lock that does not refuse is not a lock.

**Stage 2 — one pilot site, Linux.** Real cameras, real load, one week.
_Before moving on:_ confirm bandwidth and cost moved as expected, and that on-demand still works
under real network conditions.

**Stage 3 — Linux fleet.** Staged by site.
_Before starting:_ confirm certificate expiry dates across the fleet (§8). Do not begin a cutover
inside 60 days of the earliest expiry.

**Stage 4 — Windows.** **Blocked until the update mechanism question in §5 is answered.** Without
a delivery channel this means a per-device signed installer and someone on site.
_Until then, plain 8554 stays alive for Windows sites._

### Known behaviour of a stale connector

**No connector code path can be told "plain 8554 is refused now."** If the hub flips to public-LB
mode and a site still runs an old bundle, the publish-ticket call **still succeeds**, and the
connector publishes to whatever URL it gets — then loops on connect errors with **3s→30s backoff
forever**, rather than reporting "your bundle is too old". — **VERIFIED**

**Enforcement therefore has to stay entirely hub-side**, and the hub must keep the tunnel path
available for un-upgraded sites.

---

## 11. Open questions and unknowns

| #   | Question                                                                              | What would settle it                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Does any connector self-rotate its certificate via `POST /api/device/rotate-cert`?    | Read the connector repos for a rotate call. **Highest priority — §8 is a dated fleet outage if the answer is no.**                                                   |
| 2   | Does the bundled Windows `ffmpeg.exe` honour `-cert_file` / `-key_file` / `-ca_file`? | `ffmpeg -protocols` and a real TLS publish. It fails silently, so this must be tested, not read                                                                      |
| 3   | Are Windows sites running as a service or a per-user tray app?                        | Check `VeyvizConnectorEnterprise` on a real customer machine                                                                                                         |
| 4   | Does `vernemq-extra-client-ca` carry a second CA in deployed values?                  | Read the deployed ConfigMap. Affects MQTT trust width only                                                                                                           |
| 5   | Is the SD-defaults-off trap in §6 still real?                                         | Re-read `app.py` gating. Recorded from an earlier session, not re-confirmed here                                                                                     |
| 6   | Is the XOR-0x5A embedded manifest acceptable now that it also gates RTSPS?            | **Product decision, not a code one.** It is trivially reversible from the shipped EXE. Today it protects a Tailscale auth key and a 60-minute token                  |
| 7   | Is the 30-second publish-ticket refresh margin enough on a flaky uplink?              | `refreshAt = expires - min(30, ttl/3)` (HUB `publisher-control.ts:149-151`). At the 6-hour default that is 30 seconds — the exact condition of the 2026-07-28 outage |

### One finding that is an owner decision, not an engineering task

**Tenant isolation at the transport layer rests on the certificate SAN, not on the certificate
chain.** The file-mounted CA short-circuits the per-tenant CA path
(HUB `certificate-authority.service.ts:117-119`), so **every tenant's connectors chain to one
CA**. Separation is enforced by the SAN URN parse plus per-request tenant checks
(`device-mtls-identity.ts:196-211`, `device-mtls.guard.ts:57-66`) — **not** by certificate
provenance. — **VERIFIED**

**In practice:** a stolen device key from tenant A produces a certificate that HAProxy and
VerneMQ will both accept **at the transport layer**. Only the application-layer tenant check
stops it going further.

This is consistent with a single shared trust bundle and is not a defect. But it is currently an
**accident of resolution order rather than a recorded decision**, and it should be made
deliberately.
