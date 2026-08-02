# What a Veyviz box has to contain, and how big it has to be

For the product owner. Two questions: what actually ships on a customer's box, and what
hardware that needs.

**How to read the numbers.** Every figure here is tagged.

- **[measured]** — a real number read from a real measurement in this repo.
- **[ceiling]** — a limit written in `docker-compose.vm.yml`. A ceiling is what a part is
  *allowed* to use, not what it *does* use. Summing ceilings overstates reality, badly.
- **[estimate]** — worked out on paper by me. Nobody ran it. Every one of these is listed
  again at the bottom under *What I am least sure about*.

Nothing was built or run to produce this document. Memory ceilings come from
`docker-compose.vm.yml`; image sizes come from `tools/quality/size-budget-baseline.json`
(entries recorded as measured). Third-party images — Mongo, Postgres, Redis, VerneMQ, Caddy,
coturn, MediaMTX, ClamAV, Loki, Promtail — **have never been measured anywhere in this repo**,
so they carry no number rather than a guessed one.

The `docker-compose.vm.yml` file defines **44 parts**, not 45 (parsed, not counted by eye).
All 44 are classified below: 24 essential, 2 multi-tenant-only, 18 optional.

---

## 1. Essential — 24 parts. Remove any of these and the product stops being the product.

| Part | Memory ceiling | Image | Why it is essential |
| --- | --- | --- | --- |
| `caddy` | 96m [ceiling] | not measured | The single public front door. Handles the certificate and passes every browser, phone and camera request inward. Nothing else in the file listens on a public port. |
| `web` | 192m [ceiling] | 62.5 MiB [measured] | The web interface, and the only place cameras, sites, zones and AI rules are set up. The phone reads that setup; it cannot create it. |
| `api-gateway-core` | 512m [ceiling] | 67.7 MiB [measured] | The single entry point for every app request. Checks who you are and what you may see, then calls the service that owns the answer. |
| `alerts-service` | 192m [ceiling] | 54.6 MiB [measured] | Owns creating, listing and acknowledging alerts. Alerts are the product. |
| `topology-service` | 768m [ceiling] | 52.9 MiB [measured] | Owns cameras, sites, zones and AI rules. Without it the box does not know what a camera is. Highest ceiling of any of our own services. |
| `recordings-service` | 192m [ceiling] | 101.5 MiB [measured] | Owns recorded video: segments, playback, export. Carries ffmpeg, which is why it is twice the size of its siblings. |
| `mobile-experience-service` | 384m [ceiling] | 57.2 MiB [measured] | Builds the phone app's screens and inbox. The phone talks to this and nothing else. |
| `analytics-service` | 192m [ceiling] | 53.8 MiB [measured] | Counts, occupancy and dashboard figures. |
| `mqtt-bridge` | 192m [ceiling] | 50.3 MiB [measured] | Translates between the cameras' own messaging language and the rest of the system. Cameras speak it; nothing else does. |
| `signaling` | 192m [ceiling] | 59.3 MiB [measured] | Sets up a live video connection between a phone and a camera. Without it, no live view at all. |
| `mediamtx` | 192m [ceiling] | not measured | The video server itself. Camera video in, phone/browser video out. |
| `turn` | 192m [ceiling] | not measured | The relay for viewers who cannot reach the box directly. This is the one part touching the still-open relay question — see note 6. |
| `mqtt` | 384m [ceiling] | not measured | The message broker every camera and edge device connects to, using certificates as the door. The device front door. |
| `mongo` | 3072m [ceiling] | not measured | The database of record: alerts, cameras, recordings, analytics. The ceiling badly overstates it — the file pins its internal cache to 0.75 GB. |
| `redis` | 768m [ceiling] | not measured | Short-term buffer for live event streams. Never the source of truth. The file sizes its streams at about 200 MiB. |
| `redis-auth` | 192m [ceiling] | not measured | Holds sign-in sessions and the rate limits that stop password guessing. The **capability** is essential; the separate container is not — see note 2. |
| `keycloak` | 512m [ceiling] | 249.6 MiB [measured] | The sign-in system. All logins, roles and permissions. The most disproportionate thing in this list — see note 3. |
| `keycloak-db` | 192m [ceiling] | not measured | Keycloak's own database. Keycloak does not start without it. |
| `cloud-processor` | 384m [ceiling] | 439.7 MiB [measured] | The AI. Reads camera video and detects what is in it. Largest essential image. |
| `live-transcoder` | 1536m [ceiling] | 318.1 MiB [measured] | Converts camera video that phones cannot play into video they can. Near-idle if every camera publishes browser-friendly H.264 — see note 5. |
| `runtime-config-refresher` | — | not measured | Regenerates configuration and restarts the parts that need it. **Holds the keys to the whole machine — see note 4.** |
| `mqtt-pki-init` | one-shot | not measured | Creates the certificates cameras use to prove who they are. No CA, no camera can connect. Uses no memory once done. |
| `webrtc-pki-init` | one-shot | not measured | Creates the certificates the live video path needs. It will not start without them. Uses no memory once done. |
| `internal-http-pki-init` | one-shot | not measured | Creates the internal certificate authority that the databases and every service boot through. Removing it means turning off encryption between the parts, which is a different and larger decision. |

## 2. Multi-tenant only — 2 parts. Correct for our cloud, pointless on one shop's box.

| Part | Memory ceiling | Image | Why it does not belong on a box |
| --- | --- | --- | --- |
| `api-gateway-alerts` | 512m [ceiling] | 67.7 MiB [measured] (same image as core) | A second copy of the entry point, dedicated to alert traffic so a flood from one customer cannot starve everyone else. On a box there is one customer, so there is nothing to isolate from. Saves 512m of ceiling and one part. |
| `api-gateway-alerts-tls` | 64m [ceiling] | not measured | Exists only to put encryption in front of that second copy. Remove the copy and this has nothing to serve. |

## 3. Optional — 18 parts. Each is a real feature or a real convenience, and each is a decision.

| Part | Memory ceiling | Image | What is lost by removing it |
| --- | --- | --- | --- |
| `watchlist-service` | 192m [ceiling] | 54.0 MiB [measured] | Watchlists — being alerted when a specific face or plate appears. One of only two reasons ClamAV is in the stack at all. |
| `reports-service` | 192m [ceiling] | **362.9 MiB [measured]** | Scheduled PDF reports by email. Largest image in the repo, because it carries a whole web browser to draw the PDFs. Nothing in the live, alert or recording path calls it. |
| `forensics-service` | 192m [ceiling] | 51.5 MiB [measured] | Forensic case work. Removing it takes three other parts with it. |
| `forensics-db` | 192m [ceiling] | not measured | A second database existing only for forensic cases. Nothing else reads it. |
| `forensics-migrate` | one-shot | 51.5 MiB [measured] (same image) | Sets up that second database. Nothing to set up if forensics does not ship. |
| `forensics-mock-processor` | 96m [ceiling] | not measured | A stand-in for a third-party system, used for our own testing. **This should never be on a customer's box in any tier.** |
| `clamav` | **2048m [ceiling]** | not measured | Virus-scanning of uploaded files. A quarter of an 8 GB box, plus a signature database the file's own comment says can exceed 1 GB, plus an updater that keeps re-downloading it. Only watchlist and reports use it; drop both and it has nothing to scan. |
| `integration-dispatcher` | 128m [ceiling] | 53.4 MiB [measured] | Sending events onward to a customer's other business systems. A home or small-shop tier has nothing to send them to. |
| `loki` | 256m [ceiling] + a store that grows without limit | not measured | Central log storage. Earns its place across a fleet we cannot log into. On one box the same lines are already on the box. |
| `promtail` | 128m [ceiling] | not measured | Feeds logs into Loki. No Loki, no job. It also reads the whole machine's container storage, which a customer box does not need. |
| `redis-telemetry-trimmer` | 96m [ceiling], zero today | not measured | Trims old telemetry. Already switched off by default and set to dry-run, so it removes nothing today. A setting on the writer does the same work with no part at all. |
| `keycloak-admin-proxy` | 64m [ceiling] | not measured | Publishes the sign-in system's admin console behind an allowlist. That protection earns its place on an internet-facing host; on a box you reach it over the local network. |
| `keycloak-demo-user-bootstrap` | one-shot | reuses Keycloak image | Creates demo logins. Already behind a demo-only switch. Demo only. |
| `demo-access-bootstrap` | one-shot | not measured | Gives those demo logins access. Same switch, same demo-only purpose. |
| `web-tls` | 64m [ceiling] | not measured | Puts encryption in front of the web interface *inside* the box. Removing it is an edit to the front door's configuration, not a loss of a feature. |
| `api-gateway-core-tls` | 64m [ceiling] | not measured | Same, for the entry point. |
| `mqtt-bridge-tls` | 64m [ceiling] | not measured | Same, for the camera bridge. |
| `signaling-tls` | 64m [ceiling] | not measured | Same, for live video setup. |

**The four `-tls` parts are one decision, not four.** They stand or fall together and the work
is a configuration edit. Note the `internal-http-pki-init` job that issues their certificates
is in the *essential* list and is a separate, larger question — the databases boot through it
too.

---

## 4. What hardware each tier needs

### Home / small shop — 8 GB, ~4 cameras

| | |
| --- | --- |
| Memory | **8 GB. This is a floor, not a target.** [estimate] |
| System disk | 250 GB SSD [estimate] |
| Video disk | **2 TB** [estimate] |
| Cameras | **4** [estimate] |

**Assumptions this rests on, all of which change the answer if they are wrong:**

- Every camera publishes browser-friendly H.264 video. If they do not, the converter has to
  work on every stream and this tier does not hold. **Specifying the right cameras is worth
  more than removing any part on this page.**
- Recording is motion-triggered, not continuous. Roughly one fifth of the day. [estimate]
- Two weeks of recordings kept. [estimate]
- Reports, forensics, watchlists, virus scanning, central logging and the second entry point
  are all removed.

Memory arithmetic [estimate]: about 1.2 GB across our ten services, 1.0 GB database, 0.65 GB
sign-in plus its database, 0.3 GB the two short-term stores, 0.25 GB the camera broker, 0.2 GB
video server and relay and front door, 0.35 GB the AI, 0.4–0.8 GB the video converter — call it
**4.4–5.0 GB**, plus about 0.7 GB for the operating system and for buffering recording writes.
8 GB is honest. **4 GB will thrash and is not worth attempting.**

Note the ceilings in the tables above sum to roughly 10.3 GB for the essential set. That is not
a contradiction: the database ceiling of 3072m fronts a cache pinned to 0.75 GB, Keycloak's
512m fronts a program pinned to 384m, and the converter's 1536m is headroom that only fills
when several difficult cameras convert at once.

Disk arithmetic [estimate]: video at 2 Mbit/s uses about **21.6 GB per camera per day**
recording continuously. Four cameras recording about a fifth of the time, kept for two weeks:
roughly **240 GB**. A 2 TB disk gives comfortable room to raise quality or retention later.
Continuous recording on the same four cameras for the same two weeks would be about **1.2 TB** —
the same disk, nearly full.

### Mid-business — 16 GB, ~16 cameras

| | |
| --- | --- |
| Memory | **16 GB** [estimate] |
| System disk | 500 GB SSD [estimate] |
| Video disk | **8 TB, and read the retention note** [estimate] |
| Cameras | **16** [estimate] |

**Assumptions:**

- Still all browser-friendly H.264. [estimate]
- Reports and watchlists kept, so virus scanning comes back with its 2048m ceiling and its
  signature database. Forensics still removed.
- A mix of continuous and motion-triggered recording. [estimate]
- 30 days retention. [estimate]

Disk is where this tier gets expensive, and **retention is the price lever, not camera count.**
Sixteen cameras at 4 Mbit/s recording *continuously* for 30 days is about **20.7 TB** [estimate].
The same cameras recording about a fifth of the time is about **4.1 TB**. The gap between those
two numbers is larger than every other hardware decision on this page combined. Settle
retention and recording mode before quoting a disk.

**The AI does not scale with camera count.** Its default is to analyse **2 camera streams at a
time** (a configured default, read from the file, not measured). Sixteen cameras does not mean
sixteen lots of AI work; it means a queue. Whether that queue is acceptable is a product
question nobody has answered.

---

## 5. What I am least sure about

Everything in this section is a number I worked out, not one I measured.

1. **Every RAM figure for actual usage.** I have real ceilings from the compose file and no
   real measurements of what any part uses at rest or under load. The 4.4–5.0 GB steady-state
   figure is arithmetic on top of reasoning about each part, not an observation. **8 GB is a
   judgement, not a result.**
2. **Both camera counts — 4 and 16.** Reasoned from memory and from how the AI is configured.
   Neither has been tried. They could be out by a factor of two in either direction.
3. **The processing ceiling, which I did not examine at all, and which I think is the real
   limit.** These tiers are sized on memory. A mini-PC will very likely run out of processing
   power before it runs out of memory, especially if any camera needs its video converted. **No
   processor figure appears anywhere in this document because there is no honest one to give.**
4. **Every video bitrate.** The 2 Mbit/s and 4 Mbit/s figures are conventional numbers for
   these camera classes, not measurements of the cameras we sell. Storage scales directly with
   these, so a customer whose cameras are set to 8 Mbit/s needs twice the disk in the table.
5. **The one-fifth "motion-triggered" duty figure.** A busy shop front records far more than
   that; a stockroom far less. This single assumption swings the home-tier disk between about
   240 GB and 1.2 TB.
6. **All ten third-party image sizes.** Mongo, Postgres, Redis, VerneMQ, Caddy, coturn,
   MediaMTX, ClamAV, Loki and Promtail have never been measured in this repo. Our own images
   come to about **1.5 GiB for the essential set** [measured] — the total download for a box is
   that plus an unmeasured amount.
7. **The disk sizes, which follow from 4 and 5.** They are as uncertain as their inputs.
8. **The specific mini-PC.** I named an Intel N100 class machine in the install guide as a
   plausible shape. No Veyviz software has been run on one. What is *certain* is only the
   negative: **nothing here has ever been built for ARM chips**, so a Raspberry Pi is ruled out
   on fact, not on judgement.

---

## 6. Notes that change the shape of the answer

1. **This compose file is not the whole product.** `services/` holds 24 packages; the file
   omits nine of them, including `device-identity` — the part that in the real product signs
   every camera certificate. The file fakes that with a small one-off script. It also points
   one service at a plate-recognition host that no part in the file provides. **Which of those
   nine a box actually needs is a separate pass that has not been done.** Do not read "strip the
   compose file down" as "build the box image" — they are different jobs.
2. **The two short-term stores can become one.** They are split for blast radius, not for
   function. Saves 192m and one part. The *capability* is essential; the second container is
   not.
3. **Sign-in is the most disproportionate thing on the box.** A 249.6 MiB image [measured], a
   Java program, a whole second database and its storage — about 650 MB of memory [estimate] —
   to manage one shop's three logins. It is essential exactly as the code stands today, because
   the entry point brokers credentials to it by an approved decision. But **if one thing in the
   essential list deserves a replacement study for a home box it is this**: the four feature
   services listed as optional, all together, free less memory than sign-in and virus scanning
   do.
4. **One part holds the keys to the whole machine.** `runtime-config-refresher` needs the
   ability to restart other parts, and the way it does that gives it, in practice, complete
   control of the box. On a machine we operate that is a fair trade. On hardware sitting in a
   customer's shop it is a security decision that **has not been made**, and it should be made
   before anything ships.
5. **Removing a part is not the same as removing a feature.** The phone service reaches for
   analytics and plate recognition; the web dashboard has report and forensics panels. Deleting
   the parts without switching the features off in the app leaves screens that reach for
   something that is not there. The clean lever for the entry point is its route-group setting,
   which is checked at startup and rejects unknown values — that is supported configuration,
   not a trick.
6. **Nothing here touches the introducer, the direct-connection design, or content-free
   notifications.** This file contains no introducer and no notification path at all. The only
   part that bears on the relay question is `turn`, which today is a full relay running on the
   box. Whether the fallback relay for customers whose direct connection fails lives on the box,
   in our cloud, or nowhere is **untouched by this document and stays open**.
7. **The camera door is closed from outside in this file.** The camera broker is published only
   to the machine itself, which is correct for our cloud and wrong for a box, where the cameras
   are on the local network and must reach it. That is a change to the box's own compose file,
   which another lane owns — flagged here so it is not missed.
