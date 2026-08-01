# Cloud cost validation — what the last seven lanes of work actually save

Date: 2026-07-31. Project `veyviz-product`, region `asia-south1` (Mumbai).
Read-only review. Nothing was deployed, applied, pushed or mutated to produce this.

---

## The one-line answer

**The seven lanes save $0.00 per month.**

Not "a small amount". Not "hard to measure". Zero, to within a few cents a month, and the
arithmetic for each lane is below. Every one of them is a real improvement to something —
security, build speed, how much code there is to maintain — and not one of them is an
improvement to the bill.

The reason is simple and it has been true of this product for a month: **the bill is
network, and none of these lanes touched network.** Over half of the $811/month is data
moving in and out of Mumbai. The cluster itself is running at about a third of the
smallest size it is allowed to be, so removing an app, shrinking an image, or deleting
25,000 lines of code changes nothing a meter is attached to.

---

## Lane by lane, with the sums

### 1. `mobile-retire` — retiring the old phone apps

**Saving: $0.00/month.** Two places it could conceivably have moved money, and neither does.

_Cloud Build source uploads._ Deleting the old phone app, the design-mockup assets and
their tools removes 30.47 MiB from what gets packed up and sent to Google every time we
build. Those uploads land in a bucket that charges $0.026 per gigabyte per month. At
twenty builds a month that is 0.6 GiB less accumulating, or **1.6 cents a month**, growing
by another 1.6 cents each month. After a full year it is nineteen cents. Upload traffic
_into_ Google is free, so the transfer itself costs nothing either way.

_A deleted build definition._ `cloudbuild.mobile-next-ci.yaml` is gone. When it ran it used
an 8-core builder with a 30-minute ceiling, which costs at most **48 cents per run**. But it
was locked to a branch (`codex/mobile-release-closure-integration-v1`) that this work
stream left behind, so there is no evidence it has been running at all. Honest figure:
somewhere between $0.00 and a few dollars a month, and most likely $0.00.

**What it is genuinely worth:** one phone app instead of two. Half as much to test, half as
much to keep building, one identity that can be shipped to a store. That is a real saving
of people's time. It is not a saving on the invoice.

### 2. `door-a` — deleting the dead direct-feed configuration screen

**Saving: $0.00/month.** This removed a set of settings in the admin screens that looked
like they controlled where high-definition AI video goes, and did not. Nothing in the
cloud was ever charging for them.

**What it is genuinely worth:** an operator can no longer fill in a box, be told it saved,
and get no behaviour from it. That class of "decoy setting" is exactly what caused the
webhook and watchlist-recipient defects earlier in the programme. Worth doing. Worth $0.

One consequence to note for later: the routable address for a direct feed now comes from
the connector's own live report of the listener it is running, rather than from a box a
human typed into. That is the correct design, and it is a _precondition_ for the biggest
saving available anywhere in this document (see §4). It does not on its own turn any of
that saving on.

### 3. `docker-dhi` — hardening the container images

**Saving: $0.00/month, and the images get very slightly _bigger_.**

This lane removes the package managers (`npm`, `yarn`, `corepack` and friends) from every
running container. The lane's own review already caught the important honesty point and
the documentation now says it plainly: **removing files in a later step does not remove
them from the image.** The original bytes are still in the base layers underneath; the
removal writes a small "this is deleted" marker on top. So the thing we download to each
machine goes up by kilobytes, not down by megabytes.

Even if it had gone down: images are stored in Artifact Registry and pulled by machines in
the same region, which is free. The whole line for Artifact Registry, Secret Manager, KMS
and Cloud Storage combined is **$3.72/month**, so the entire storage of every image we have
ever built is a rounding error. There is nothing there to win.

The `.dockerignore` change (excluding 174 MiB of Terraform downloads, agent caches, the
phone apps and the docs from the build context) makes local builds faster. It does not
reduce what is uploaded to Cloud Build, because the _separate_ upload filter
(`.gcloudignore`) already excluded the Terraform files. Best case it shaves seconds off
each build; at $0.016 per builder-minute that is **under a dollar a month**, and it was
not measured.

**What it is genuinely worth, and it is worth a lot:** if something ever gets a foothold
inside a running container, it can no longer install and run arbitrary software. That is a
straightforward reduction in what a break-in can do. The script also fails the build if a
future base image moves those files somewhere new, which is the difference between a
hardening measure and a hardening measure that quietly stops working. Buy it for the
security. Do not buy it for the money.

### 4. `runtime-limits` — running the data stores as a normal user, and one CPU reservation

**Saving: $0.00/month today.**

Two things landed. The first is security: both Redis data stores were running as the
machine's most privileged user because of a gap between the image and how we start it, and
they now run as an ordinary user with a read-only system disk. Cost: nothing. Value:
material — one of those two is the only Redis reachable from the tailnet.

The second _looks_ like a cost change and is not, yet. The chart's default CPU reservation
for the virus scanner drops from 250 to 50 thousandths of a core. Production already had
that override applied on 2026-07-26, so on the live system this changes literally nothing.
What it changes is the **default**, which is what the new project will inherit.

That matters, but not as a saving. A CPU reservation is a promise the scheduler holds open;
it only becomes money when releasing enough of them lets you delete a machine. Today the
cluster reserves about 2.03 cores and 7.3 GiB across 33 components against a floor of 6
cores and 24 GiB — a third full. Freeing 0.2 of a core removes no machine and saves $0.

Where it _will_ count: the target is the whole product on **one** `e2-standard-2` machine,
which offers roughly 1.93 usable cores and about 6 GiB of usable memory. Against today's
7.3 GiB of reservations, **memory is what does not fit, not CPU.** So this change is a step
in the right direction on the wrong axis. Getting to one machine needs memory reservations
cut by well over a gigabyte, and nobody has done that piece of work.

### 5. `bundle-ci` — size guardrails for the website bundle

**Saving: $0.00/month on GCP, and GitHub Actions minutes go up.**

Nothing about what we ship got smaller. The lane recorded, for the first time, what the
sizes actually are — the browser download is 4.04 MB and the server half is 9.03 MB — and
added a check that runs on pull requests so a future change that doubles them gets caught.
Every one of the 25 container images still has **no recorded size at all**, so any claim
that images "got smaller" in this programme cannot be supported by the repository's own
measurements.

The lane also deliberately did _not_ apply a Next.js import optimisation, and the note
explaining why is the most useful thing in it: the packages worth optimising were already
optimised by default, and the one that would have helped silently did nothing because of
how our shared library exports things. The real problem — about 500 kB of Node internals
being shipped to the browser on 14 of the 26 screens — is in `libs/shared` and is still
there. That is a page-load-speed problem for customers on poor connections. It is not a
bill problem: the website is served through the load balancer, whose data charges are
already inside a $40/month fixed minimum we pay whether we use it or not.

### 6 and 7. `dead-tools` and `mobile-reports` — both lanes failed

**Saving: $0.00/month.** They produced no change. Even had they succeeded: deleting 93
unreachable check scripts and making phone reports read-only are both zero-dollar items,
for the same reason as everything above.

---

## What is actually left on the table, biggest first

The bill is **$811/month**. Here is where every remaining dollar is, ranked. "In source"
means the change exists in the code or configuration right now and only needs to be
deployed. "Needs the new project" means it cannot be done to the running system at all.

| Rank | Change                                                               | $/month    | Status                                              |
| ---- | -------------------------------------------------------------------- | ---------- | --------------------------------------------------- |
| 1    | Stop sending AI video on a round trip through Mumbai                 | see note   | Half in source, needs a key and a per-camera switch |
| 2    | Give the machines public addresses and delete the network translator | see note   | Plumbed, switched off, needs the new project        |
| 3    | Build the cluster in one zone instead of three                       | **$73.00** | Plumbed, set nowhere, needs the new project         |
| 4    | Commit to a year of machine usage up front                           | **$65.22** | Product Owner only — a financial commitment         |
| 5    | Drop the second, standby machine pool                                | **~$62**   | Already absent from the new project's plan          |
| 6    | Move the managed Redis in-house                                      | **$45.99** | **In source**, needs a rebuild                      |
| 7    | Collect only system metrics, not everything                          | **$35.36** | **In source**, needs a deploy                       |
| 8    | Smaller, cheaper machine disks                                       | **$6.00**  | **In source** (new project's plan)                  |
| 9    | Stop writing a log line for every healthy request                    | **$3.65**  | **In source** since 2026-07-26, never deployed      |

**Note on ranks 1 and 2.** Together they are one measured amount: **$427.57/month** of
network charges (Cloud NAT $251.34 + internet egress $176.23). Splitting it between the two
levers has been done before, and the split was arrived at by assuming which workload the
traffic belongs to rather than by observing it — see the network section below. The pair is
the largest thing on this bill by a wide margin; how much of it each lever takes is not
established, and no figure should be quoted for either one until flow logging runs.

**In source and merely undeployed: $91.00/month.** That is the cheapest money in the
building and it is sitting still because there is a deployment freeze.

**Needing the new project: about $561/month**, of which $427.57 is the network pair above.

**Needing only the Product Owner's signature: $65.22/month.**

---

## The network question, checked against the source

More than half the bill is two lines: **Cloud NAT $251.34** and **internet egress $176.23**.
Both are charged by the gigabyte, which is why counting up machines and pods will never
find them.

### What drives Cloud NAT here

Cloud NAT is a translator we pay for _because the machines have no public addresses of
their own_. `enable_private_nodes` defaults to `true`
(`deploy/terraform/modules/gke-foundation/variables.tf:24`) and no committed configuration
turns it off. There is also a `create_cloud_nat` switch sitting right beside it, described
in its own text as "the NAT gateway is otherwise billed for nothing", also defaulting to on.

One thing a reader will assume is on this meter and is not: **talking to Google's own
services.** `private_ip_google_access` is on
(`deploy/terraform/modules/gke-foundation/main.tf:220`), so image pulls, Cloud Storage
uploads, Secret Manager reads and log writes reach Google over the private path without
touching the translator.

There is a trap recorded in the plan and still present: the cluster definition tells
Terraform to ignore changes to the private-networking block, so flipping this switch does
nothing at all until that line is removed first.

### Does the direct-feed work remove billable traffic? Nobody can say yet, and the per-camera figure should not be quoted

What is measured and billed is one number: **4,116.7 GiB inbound and 1,468.6 GiB outbound
per month on Cloud NAT**, from three sampled days scaled to 30.44 days
(`artifacts/web-simplification/cost-reduction-plan.md:33`). That is the whole of the
evidence.

The $26.70-per-camera figure quoted elsewhere is that same number divided by the camera
count — 4,116.7 ÷ 30.44 ÷ 16 gives the 8.45 GiB/day/camera that the inbound half is built
from. **It is an allocation, not a measurement**, and it cannot be used to argue about
which workload the traffic belongs to, because it was derived by assuming the answer.
Splitting it into a "direct feed removes this much, public nodes remove that much" pair
repeats the same mistake one level down. Treat every per-camera dollar figure in this
programme's documents as unattributed until the check below runs.

**What is genuinely unknown: which workload opens these connections.** The AI feed pulling
frames back down is one candidate. The media relay is a serious rival — it carries every
live stream to every phone and browser, it sits inside the cluster, and it opens its
connections outward, so all of it is on this meter. Production RTSP ingest is a third path
again, arriving on the Tailscale machine-ingress load balancer
(`veyviz-product-machine-ingress.tail4507f4.ts.net`, `mqtt_server_additional_dns_names` in
the approved tfvars) into a ClusterIP-only MediaMTX, and no reading of the source settles
how much of the NAT meter that accounts for.

**The one next step, and it costs almost nothing:** turn on flow logging for the cluster's
network for one hour and read it. Until that runs, no dollar amount should be attributed to
the direct-feed work, and no connector release should be planned around one.

Second, **direct feed is off everywhere and cannot be switched on today.** The verification
key that makes it work (`streamTicket.publicKeyPem`) is empty in the chart default and
absent from the production settings entirely, and the design deliberately fails closed when
it is missing. So the machinery is built and joined up in the code, and the saving is worth
exactly $0 until an operator generates that key, deploys it, and enables direct delivery
camera by camera.

---

## Additional opportunities, ranked by whether they are worth the trouble

**Worth pricing properly (nobody has):**

- **The 32 always-on video conversions.** Sixteen cameras each run two continuous
  conversion jobs whether or not a single person is watching. They cost nothing directly —
  they use CPU on machines we already pay for — but they are what _generates_ the outbound
  gigabytes, and they are a plausible reason the product needs more than one machine. The
  on-demand connector work already written is the fix. Worth measuring what turning it on
  does to both the CPU floor and the outbound traffic.
- **The load balancer minimums, $40.15/month.** We pay two fixed front-door bundles, one
  global and one in Mumbai, regardless of traffic. Merging them would save roughly $18–22.
  **Recommended against** on the evidence available: the second one is the strict
  certificate-checked path for cameras and vendor systems, and merging it into the browser
  path would weaken that boundary. Priced here so nobody rediscovers it and does it.

**Real but small enough to ignore:**

- The Cloud Build staging bucket (`veyviz-product_cloudbuild`, 4.63 GiB, US multi-region,
  no cleanup rule and not managed by Terraform) costs **12 cents a month**. Add a deletion
  rule because unbounded growth is untidy, not because it is money.
- Google's own 7-day undelete window is billed on all 11 buckets and nobody declared it.
  About **5 cents a month**.
- All storage everywhere is **$0.665/month**. Moving every byte we own to the cheapest
  archival tier saves **42 cents**. Storage is not a cost lever on this product and no
  further effort should go into it.

**Not a cost item but the most serious finding still open:** the nightly database backup is
about 5 KB and has grown by 235 bytes in twelve days while the product ingested 12.2 GB.
A real backup grows with the data. Nobody should assume a restore is possible until
someone restores one and counts the records. That is a survival issue, not a budget one.

---

## In source now versus needing the new project

**Already in source — deploy and the money appears:**

- Managed metrics narrowed to system components only (`monitoring_config`, $35.36)
- Managed Redis replaced by in-house Redis (`redis_mode: in-cluster`, in both the current
  and the new project's settings, $45.99)
- The per-request log line removed from the gateway ($3.65, committed 2026-07-26 and still
  not deployed)
- Smaller, cheaper machine disks in the new project's plan ($6.00)
- One machine pool instead of two in the new project's plan (~$62)

**Plumbed but switched off, and needs the new project to land:**

- One-zone cluster (`cluster_location` exists, is set in no settings file, $73.00 — and
  this is not a control-plane discount, it is a $74.40/month Google credit that only
  applies to single-zone clusters)
- Public machine addresses and no network translator (`enable_private_nodes`,
  `create_cloud_nat` — both exist, both default to the expensive setting, ~$184–250)
- Cheaper network tier for outbound traffic (not plumbed at all; the rate could not be
  confirmed, treat as $40–62 and check the console)

**Neither, and blocked on someone else:**

- Direct AI feed enablement — needs a key generated and delivered, then per-camera
  switching (share of the $427.57 network pair, not yet established)
- A one-year machine commitment — a financial decision only the Product Owner can take
  ($65.22)

If everything above lands, the bill goes from **$811 to roughly $95–160/month**, which is
the stated target. **None of it comes from the seven lanes reviewed here.**

---

## What to do next, in order

1. **Turn on flow logging for one hour and read it.** It costs almost nothing, and it is the
   only thing that establishes which workload is opening the connections behind $427.57/month
   of network charges. Until it runs, the direct-feed case has no size, and nobody should
   build a connector release around one.
2. **Deploy the $91/month that is already written.** It needs a deployment window, not a
   decision.
3. **Put the three network switches into the new project's settings on day one.** Building
   the new project with private machines and a regional cluster would bake in $257/month
   of avoidable cost that then costs a full-day outage to undo.
4. **Cut over a gigabyte of memory reservations** before claiming the single-machine target
   is reachable. CPU already fits; memory does not.
5. **Restore a database backup into a scratch copy and count the records.** Unrelated to
   cost. More important than all of it.
