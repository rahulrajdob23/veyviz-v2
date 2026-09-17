# 06 — Media Architecture Program: Reconciliation and Absorption

**Written 2026-08-07.** The owner adopted the Codex proposal
`docs/architecture/proposals/2026-08-07-final-media-architecture-and-packs.codex.md`
(fixed four public IPs, private nodes, connector-first viewer WebRTC, H.265 ladder,
<= USD 200/month cost cell). This document is the authority for HOW that program runs
alongside the in-flight multi-tenant provisioning (MTP) program. Where the Codex doc
and this document disagree, this document wins; where neither speaks, delivery/01–05
apply unchanged. Every claim here was verified against source or `origin/integration/mtp`
on 2026-08-07 by three read-only agents (verification, progress audit, collision map).

## A.0 — 2026-08-10: THE ADDRESS BUDGET WAS COUNTED IN THE WRONG UNIT. Read delivery/07 first

**The "fixed four public IPs" premise this whole document is built on is unsound as stated, and
the correction is now canonical in [`07-product-media-flow-and-public-doors.md`](./07-product-media-flow-and-public-doors.md).
Read 07 before doing any media, ingress, load-balancer or address work in this program.**

Measured by the owner on `veyviz-staging`, 2026-08-10:

- **The in-use address quota counts FORWARDING RULES, not addresses.** Control experiment:
  deleting an idle reserved address moved the STATIC meter 2→1 within a minute while the IN_USE
  meter never moved. An earlier per-minute log shows the IN_USE meter stepping 3→4 at 14:07:13,
  the exact second a forwarding rule was created.
- **The regional meter counts nothing here** — `asia-south1 IN_USE_ADDRESSES` reads `0.0` while
  two regional addresses are in active use. Everything lands on the global meter. Any reasoning
  of the form "2 regional + 2 global fits, they are separate quotas" was counting against a
  meter that does not count.
- **Therefore sharing one address across several services buys NO headroom.** Three services on
  `34.47.148.169` consume three units, not one. Section 4 of the Codex doc and every "four IPs"
  statement in this program must be re-expressed in forwarding rules.
- **There is no phantom fourth address.** 1 global rule (website) + 3 regional rules on the
  shared media IP = 4, fully accounted for. **The Google support case (formerly an owner item in this program) is withdrawn**,
  as is the owner item for it.
- **The honest budget: the product needs 5 doors against a limit of 4** — website, ingest API,
  machine ingress, TURN TCP, TURN UDP. It has never fitted, and a project rebuild changes
  nothing. Two merges close the gap without a quota request; both are specified in 07 §4, and
  **neither may ship on reasoning alone** — TURN-over-TCP through the extra HAProxy hop, and
  mTLS parity between HAProxy and the Google edge, must each be proven first.
- **Keycloak admin is Tailscale-only.** Owner decision 2026-08-10. Remove the `idp_admin` global
  address from the design; it is not created today, so this prevents a future door and stops an
  admin console being publicly reachable.

## A.0.1 — the product's media flow was written down nowhere, and two sessions guessed it wrong

Packs 00–13 cover tenancy and never describe media; the Codex proposal sits outside the delivery
set. So the model existed only in people's heads, and a session told the owner that camera boxes
push video continuously. They do not: **SD/HD arrive on demand, HD_AI in `direct` mode never
crosses a hub door, and vendor alerts arrive on the ingest API door — not the camera door.**
`delivery/07 §1` is now the canonical statement, with `verified` / `unverified-here` labels per
line. Cite it; do not reconstruct it.

## A. Verified corrections to the Codex doc — do not redo done work

1. `machine-ingress-tailscale.yaml` is **already dual-mode** (`mode: tailscale |
public-lb`, fail-closed on anything else; HAProxy RTSPS mTLS -> MediaMTX inside it).
   ~~Pack B's rename is cosmetic-only~~ and must go through the bundle renderer
   (byte-parity gate), never a hand-edit.

   > **CORRECTED 2026-08-09 — "cosmetic-only" was wrong, and believing it can take
   > machine ingress down during an upgrade.** The renderer requirement stands; the
   > cosmetic claim does not. `git show 2cba689a -M -- 'deploy/helm/veyviz-hub/templates/machine-ingress*.yaml'`
   > shows the rename carried a behaviour change on the `public-lb` branch: the
   > `machine-ingress-public` Service **gained
   > `loadBalancerClass: networking.gke.io/l4-regional-external`** and **lost** its
   > `{{- if $publicLb.loadBalancerIP }} loadBalancerIP: ... {{- end }}` block, with
   > `machineIngress.publicLb.loadBalancerIP` dropped from `values.yaml`.
   >
   > `spec.loadBalancerClass` is **immutable** on an existing Kubernetes Service — it
   > cannot be added, changed or removed after creation. So upgrading a namespace that
   > already runs `machine-ingress-public` will have the API server reject the Service
   > update, and the only way through is delete-then-recreate, which drops the load
   > balancer and its address: **a machine-ingress outage on RTSPS 8555 and MQTTS 8883,
   > and no camera or device can connect while it lasts.** A fresh namespace is
   > unaffected.
   >
   > **The template change is correct and stays.** `l4-regional-external` is part of the
   > fixed-four-IP design (the address is pinned by the Pack A shared-media reservation,
   > not by a literal `loadBalancerIP`). What was wrong was recording it as cosmetic, so
   > the upgrade hazard would have been discovered during a rollout instead of before
   > one. **Pre-upgrade check and the operator procedure are in
   > `contract-requests/l11-3.md`.**
   >
   > **EXTENDED 2026-08-09 — check the cluster version BEFORE deleting anything.**
   > The correction above sends an operator to delete a working Service, and the first
   > version of it never asked whether the cluster can serve the class it is being
   > replaced with. `networking.gke.io/l4-regional-external` requires GKE
   > **`1.33.1-gke.1779000` or later**; `gke-foundation` selects the REGULAR channel and
   > enforces no minimum version, so nothing in this repo guarantees it. On an older
   > cluster the delete succeeds, the replacement Service never gets an address, and
   > **machine ingress is down with no way back except a cluster upgrade**. The version
   > check is now the first, blocking step of `contract-requests/l11-3.md` section 3,
   > with the mutable `cloud.google.com/l4-rbs: "enabled"` annotation documented as the
   > no-delete alternative for clusters below that version. `min_master_version` was
   > deliberately **not** added to the module: it is shared with production, and pinning
   > it there would force a production control-plane upgrade as a side effect of a
   > media-lane change.

2. `WEBRTC_P2P_ONLY` exists in signaling and is already plumbed through Helm, pinned
   `'false'` everywhere. Replace with the 8.4 enum — the switch-removal work is real.
3. The gateway **already accepts `playbackCapabilities.videoCodecs` and selects
   H.265/H.264** (`mobile-live.service.ts`); the mobile client simply never sends the
   field (`veyvizPorts.ts`, zero hits). Pack E's core is client-side wiring, not server.
4. The web H.265 probe is real (`sd-playback-surface.tsx`: real offer, regex check).
5. `render-greenfield-target-profile.mjs` **hard-throws** on private nodes / Cloud NAT
   ("day-one cluster must use public nodes with no Cloud NAT"). Pack A replaces a costed
   decision — per delivery/03, the PR must carry the cost **counter-measurement** (the
   ~$251/mo NAT figure is recorded in the generator comment), not just the new assertion.
6. No media-endpoints contract exists anywhere in `libs/contracts` — Pack 0's schema is
   purely additive. coturn + turn-edge LB overlays exist (relay range 49152-50175);
   TURN certs are CSI-mounted.

## B. Absorption: media packs become lanes in the ONE matrix

There is one file-ownership matrix (delivery/README + this table). The Codex doc's
"publish a file-ownership matrix" and its per-pack owners are absorbed as follows:

| Codex pack | Becomes                                                                                                                                                                                                           | Owned paths / notes                                                                                                                                                                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pack 0     | **L0 task** (contract freeze, ~1 day)                                                                                                                                                                             | `media-endpoints-v3.ts`, `mobile-v1-p0.ts` extension (additive), viewer-capability payload, route + fallback-reason enums, ADR `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`, SUPERSEDED banners on the three named plan docs. Filed as contract-requests, merged by L0 first-in-train.                          |
| Pack A + B | **Lane l11-media-edge**                                                                                                                                                                                           | Terraform modules/profile, generator + tests, turn/machine-ingress chart work. These are L0-owned shared surfaces, many **already edited on integration/mtp** — l11 engineers in its worktree, **L0 conducts every merge**, serialized. New four-IP invariant validator ships WITH a mutation test, L10-reviewed (Class-3 rule). |
| Pack C     | **Folds into L6** (same repo, overlapping files: `config.py`, `embedded_provisioning.py`, `build.py`, bundle templates). L6's mission = pack 11 + manifest V3 + public media endpoints + AI-tailnet preservation. |
| Pack D     | **Lane l12-connector-viewer** (separable slice: `local_relay.py`, `stream_auth.py`, new signaling agent), branched from L6's integration point.                                                                   |
| Pack E     | **Folds into L9** (mobile). File sets are disjoint from the three defects today; the fullscreen/fallback surfaces are the one overlap — L9 sequences internally.                                                  |
| Pack F     | **Lane l13-web-live** (`apps/web/components/{webrtc,live}` — disjoint from L3's portal dirs). i18n keys and any BFF/gateway wiring go through L0.                                                                 |
| Pack G     | **Lane l14-media-telemetry** (new endpoint/schema via L0 contracts; dashboards/alerts with L10). `capture-environment-state.mjs` is built here or by L10.                                                         |
| Pack H     | **Not a lane. The MTP orchestrator remains SOLE deploy owner**; H0–H5 execute as its deploy phases after media wave-1 integrates.                                                                                 |
| Pack I     | **L10 evidence extension.** The "production promotion" gate is NOT authorized by any document — target remains staging certified; `NOT_READY` stands until the owner lifts it.                                    |

**Branch base is non-negotiable: every media lane branches from `integration/mtp`.**
The collision audit proved branching from `codex/product-readiness-integration` (the
doc's named base, now 47 commits / 221 files behind) would revert the merged tenancy
contract set (G2), the fresh-install convergence fixes, the operator-password-reset fix,
and would deploy a hub without the tenancy service.

## C. Sequencing (the decision)

**Follow the Codex doc's own wave order (section 10). It already sequences this
correctly; do not invent a different one.**

1. **Do NOT finish a staging deploy on the current (public-node) topology.** Pack A
   deletes that shape. Deploying it, then migrating off it, is paid twice — and it is
   what makes staging address-hungry in the first place. **Never request an IP quota
   raise to complete the old topology.** Under the four-IP design the steady state is
   2 regional (shared media IP, NAT IP) + 2 global (app, ingest). **RETRACTED 2026-08-11
   (see §A.0 and delivery/07): the quota counts FORWARDING RULES, not addresses, and the
   regional in-use meter counts nothing here — "separate quotas, do not sum" was wrong.**
   Budget in doors per delivery/07; the owner has ruled out a quota raise — close the gap
   with the delivery/07 §4 merges (measure the L3_DEFAULT option first).
2. **Wave 0 — contract freeze (L0, ~1 day).** Media endpoint schema, viewer capability
   payload, route/fallback enums, manifest V3, the ADR, SUPERSEDED banners. Blocks
   wave 1. Run the mtp/\* rebase train alongside it: ten lanes are diverged (several
   30–50 commits behind) and adding media lanes on top of that divergence is how
   programs die here.
3. **Wave 1 — parallel build.** Packs A, B, C, D, E, F, G run **simultaneously** in
   their own worktrees (see the lane mapping above). Codex's 5–7-day branch lifetimes
   are overruled by delivery/01's 2-working-day rebase-then-merge trains; everything
   else in the packs stands as written.
4. **Wave 2 — integration** in the Codex doc's merge order (0, then A+B, then C+D,
   then E+F against D's contract, then G), full suites, signed digests retained.
5. **Wave 3 — Pack H staging deploy, on the four-IP topology.** H0 read-only capture,
   H1 make-safe, H2 cutover (private nodes, manual NAT IP, shared media IP), H3 hub
   runtime + edge + three media DNS names + certs, H4 connector canary, H5 expand.
   Fresh Terraform plan and approved apply back-to-back. The MTP orchestrator executes
   this as sole deploy owner. Pack-11 WI-3's public-door proof happens here — never
   against the Tailscale-mode door.
6. **Wave 4 — Pack I** seven-day measured acceptance. **Wave 5 (production) is
   owner-gated and not authorized by any document here.**
7. **Gates added:** M1 contract freeze merged · M2 cutover complete with the four-IP
   invariant proven (zero node external IPs) · M3 direct viewer WebRTC e2e on real
   hardware (phone + Pi/AMD64, H.265 and H.264, TURN forced-fallback) · M4 seven-day
   staging cost forecast <= USD 200/month. M2–M4 join G8's certification record.

**Application-layer MTP work (tenancy, IAM, portal, publishers, signup) is
topology-independent and continues in parallel throughout all waves.** It is not
blocked by the media program and must not stall waiting for it.

### C.1 — RETRACTED: the operator-realm instruction

An earlier revision of this document said "the operator realm IS the cell's primary
realm (`veyviz-product`)". **That is wrong and is retracted.** Verified: the bootstrap
job takes its realm from `runtimePlaceholders.tenant-realm-overlay`, which is
`kgf-studio` in **both** staging and production values; `tenant.id` is used only for
secret names, namespace and labels — **no `veyviz-product`/`veyviz-staging` Keycloak
realm exists**. Pointing the operator gate at that value would point it at a customer
realm and convert the fix into the hole.

Correct position: **no operator realm exists yet.** Creating `veyviz-operators` is an
owner decision (see E). Until it exists, `PlatformRealmGuard` stays fail-closed with
`PLATFORM_OPERATOR_REALM` unset, and `GET /api/platform/tenants` must not ship enabled
to any environment. Defence in depth also required on the IAM side: nothing today stops
a tenant binding `platform.*` keys to its own roles (`upsertRole` validates key
existence only) — the gateway guard alone is not sufficient.

## C.2 — Connector findings that resize the packs (2026-08-08 parity audit)

Two measured findings from the eight-axis connector parity audit (every axis re-verified
by `codex exec`). Both are work items, not log entries.

1. **Pack D is bigger than its 5–7 day estimate: neither connector has ANY signalling
   client.** Grep for `signaling|signalling|websocket|wss|socket.io` returns **zero hits
   in both the Linux and Windows trees**. Pack D was written assuming a WebRTC surface
   would be added to existing signalling plumbing; that plumbing does not exist. The
   lane must build the signalling client itself (join the hub-authorized room, exchange
   offer/answer/ICE, validate the hub-signed ticket) before any of Pack D items 5–16 can
   land. Re-size accordingly and say so in the lane plan — do not report Pack D progress
   against the original estimate.

2. **SUPERSEDED 2026-08-09 — WINDOWS IS OUT OF SCOPE BY OWNER DECISION. Linux only.**
   The owner directed: _"leave windows bundle issues. i dont want that headache. if linux is
   good. lets keep that. please remove these unnecessary blockers."_ So this is **no longer a
   blocker on anything** — it is a blocker only on a Windows install, and there will not be one.
   The finding below stays on the record, unedited, because it is true and because it becomes
   live again the day Windows is reconsidered. Its own last line already forbids the only thing
   that could turn it into an exposure: packaging a Windows EXE. That prohibition **stands**, and
   is now trivially satisfied — nothing packages Windows.

   **Consequences, so nothing waits on this:** Pack C's Windows-parity work is cancelled, not
   deferred. L6 and l12 are **unblocked** and proceed Linux-only. The "Windows connector base
   reconciliation" owner item in section E is **closed as decided-not-built**. No work in the
   `connector_windows_bundle` repo is scheduled by this programme, and the unmerged P0 there
   (`870ce83`, four named defects, marked not-merge-ready by its own author) is left where it is.

   **Original finding, retained verbatim:**

   **BLOCKER before any Windows install: the Windows connector serves every camera
   unauthenticated.** `local_relay.py:67-91` writes a MediaMTX config carrying only
   `rtsp: yes`, an address and `paths:` — every other protocol (WebRTC, HLS, RTMP, SRT,
   RTP) therefore runs at its default, which is **on and anonymous**. Binding RTSP to
   loopback does not bind the others. Linux closes all of it at `local_relay.py:155-166`;
   the Windows README states the opposite of what the code does. **Not a live exposure —
   no Windows EXE has been packaged, so nothing is installed anywhere** — but it is a
   hard blocker on the first Windows install and a P0 for Pack C's Windows parity work.
   Fix: explicitly disable every unused protocol in the generated config, add a parity
   test asserting the Windows config closes exactly what the Linux one closes, and
   correct the README. Packaging a Windows EXE before this lands is forbidden.

## D. Working-rule rulings (Codex doc vs delivery/03)

- **`context/CURRENT_TASK.md` stays append-only.** Section 8.3's replacement is
  rejected — it would delete the coordination channel every lane uses and every agent
  auto-loads. The _generator_ (`capture-environment-state.mjs`) is adopted as an
  ADDITIONAL, linked, never-hand-edited artifact: deployment/infra state moves there;
  work-state entries stay in the log.
- Labeling (`built / decided-not-built / investigated-and-unanswered`), `notImplemented`
  lists, mutation tests on new gates, and the two-reviewer protocol apply to all media
  lanes exactly as to MTP lanes. Coordinator rules 1–11 of the Codex doc are adopted
  where stricter, overruled where weaker.
- Supersession discipline (8.1/8.2) is adopted as written: banners, not deletions.

## E. New/updated owner items

- Three staging media DNS names at Hostinger — at cutover, not before (Edge/cutover
  emits the shared media IP).
- A publicly trusted TURN certificate for `turn-staging.*` / `turn.*`.
- Acceptance of the single-zone cost cell availability tradeoff (Pack I gate).
- ~~Windows connector base reconciliation (`codex/windows-connector-hardening`) — L6/l12
  need the decision before Windows parity work starts.~~
  **CLOSED 2026-08-09, decided-not-built.** The owner took the decision: Windows is out of
  scope, Linux only. This is no longer an owner item and no longer blocks L6 or l12. See the
  superseded C.2 item 2 above for what that cancels and what stays true.
- Existing items unchanged: ~~run the apply; Tailscale creds; staging email sender;~~
  D1–D9; and the Redis publisher re-mint question (recommended: at per-publisher
  cutover, vendor-coordinated).
  **SUPERSEDED 2026-08-14 (session 18): the three struck items are done and none is an owner
  item.** The Terraform apply has run through the sanctioned script; the Tailscale credentials
  are real and that namespace passes the workload-liveness gate; the staging email sender exists
  — sender identity `product.services@veyviz.com` in the staging values plus five live Secret
  Manager secrets (register **O-4**). Remaining and engineering's, not the owner's: no email has
  been sent from staging and no realm in the running Keycloak carries an `smtpServer` block.

## A.0.2 — 2026-08-12 walkthrough audit: the joins between packs that no WI owns

A four-agent read-only audit of the seven end-to-end product flows against
`origin/integration/mtp` + all lane branches found the individual packs sound but the
SEAMS between them unowned. Each is a real work item, not a log entry. None blocks the
current customer-path merge train; all block "a customer can self-serve end to end".

1. **Checkout → provisioning is architecturally refused, not merely unbuilt.** The saga
   parks at `PENDING_APPROVAL` whose only exit is `tenancy.tenant.approve`, and the operator
   assertion refuses any non-human principal (`operator-assertion.ts:205-208`). So a payment
   webhook can **never** advance a tenant to ACTIVE on the merged tree. Pack 09's auto-approve
   mode needs an explicit machine-approval path (a distinct system-issued assertion, scoped
   and audited) that no pack defines. Owner ruling needed: does launch use operator-approve
   only (then this is fine and auto-approve is deferred), or is auto-approve in scope?
2. **The runtime tenant catalog is built and inert.** `project-catalog` publishes a
   projection no consumer reads — 14 live env-var readers across 8 services, 0 catalog
   readers, `tenancy.catalog.get` not even in the generated command catalog, and the ack loop
   fenced shut (`CATALOG_REQUIRED_COMPONENTS=[]`). So a saga-created tenant is visible only in
   the operator list; every product surface still needs a Helm re-render + restart. **The
   10-minute-tenant promise is not real until this switchover lands** (pack 02 first-consumer
   migration + contract-requests l1-7/l1-8/l1-13). This is the single highest-leverage
   post-merge item and it needs the l1-13 per-service-identity ruling first.
3. **Two incompatible entitlement snapshot schemas live in the doc set** (pack 01 WI-5's
   `modules{}/limits{cameras,sites,streams,retentionDays,aiPacks[]}` vs pack 13 §5's
   `EntitlementLimits{maxCameras,maxCameraAiAssignments,allowedAiServices,supportTier}`), and
   the merged `billing-entitlements.ts` implements a third. L0/L1 reconcile to ONE before more
   billing code lands.
4. **`resolveEntitlement` landed in `@veyviz/contracts`, but pack 13 §5 requires it in
   `libs/shared` so the web BFF can compute it** — `apps/web` does not depend on contracts.
   Either the pack's "compute the identical answer in the BFF" guarantee is dropped (screens
   round-trip the gateway) or the resolver moves. Explicit ruling, not silent divergence.
5. **Invoice/credit-note DELIVERY is owned by no pack.** Pack 13 WI-15 stops at the PDF;
   pack 12 WI-5 scopes notifications to existing alert/report channels. Nobody owns "email the
   invoice", its template, or its delivery-truth state. Same for dunning notices and T-30/7/1
   grant warnings (the in-app banner surface exists in no pack) and the operator queue for
   expiring grants (pack 02's queue is scoped to operations, not billing).
6. **`platform.subscriptions.grant` and `platform.billing.clock.advance` — permissions D12
   and staging §10 require — are absent from the merged permission catalog.** L0 adds the
   `subscriptions`/`billing` permission groups.
7. **The merged plan-catalogue schema (`billing-entitlements.ts`) cannot express an unlisted
   or termed plan** — no `publiclyListed`, `sacCode`, `term`, `version`. Pack 13's enterprise
   (unlisted) and yearly plans need these fields, and the operator write-path to edit the
   catalogue is owned by no WI (pack 02 is read-only, pack 13 WI-22 lists surfaces but not
   plan editing).
8. **delivery/04 L8 cites "pack 13 WI-13, the customer billing screen" — in merged pack 13,
   WI-13 is super-admin grants; the billing screen is WI-21.** Fix the citation or a lane
   builds the wrong item.
9. **The operator console is read-only end to end.** Every write in the playbook (create,
   approve, grant, suspend, JIT support access) has a merged BACKEND command at most and **no
   UI** — and suspend/reactivate/delete have **no command at all** (`TENANCY_OWNER_COMMANDS`
   has only approve/create/get/list). Pack 06's own "nothing checks tenant lifecycle" note is
   still literally true; `OidcGuard` enforces no suspended state. L3's console-write scope and
   L1/L2's lifecycle commands are the real bulk of "operator can run the product".
10. **The AI enablement aggregate is written but never constructed** (one missing import,
    `l4-1.md`) — so pack 07's layer-4 wrong-camera-refused and layer-5 quiet-camera-alarm are
    **unreachable dead code**. The walkthrough's FLOW 7 safety claims describe code that does
    not run. Layers 1-3 (the per-camera registry that serves only assigned cameras) ARE live.

### Modularity risks the audit ranked (fix while cheap)

- **R1 (critical): `tenant-realm-overlay: kgf-studio`** — the platform default login realm is
  named after a CUSTOMER and fans out to KEYCLOAK_REALM/ISSUER/JWKS/DEFAULT_TENANT across ~10
  container specs. Onboarding customer #2 as a first-class tenant, or standing up a real
  operator realm, is a coordinated token-trust re-issue, not a value change. `l3-operator-realm-plumbing`
  adds `PLATFORM_OPERATOR_REALM` but does NOT de-anchor this. No pack owns the de-anchoring —
  assign to L0/L2.
- **R2 (high): mobile allowlist and the tenant catalog come from different Helm sources**, so a
  new tenant's phone sign-in needs a redeploy (no app rebuild). Unify `mobileApi.allowedTenants`
  onto `tenantCatalog.tenants` before the import-parity test has to arbitrate it.
- **R3 (high): the shared internal-JWT signer defaults to forensics' key ring** — the third
  signed surface (pack 13 webhooks) inherits it silently. Delete the default; make every caller
  name its ring, while only two callers exist.

**Floor-map upload is GAP-NOWHERE** (pack 11 WI-6 planned, zero code on any branch); the
dashboard floor view always renders the hardcoded placeholder SVG and auto-distributes camera
pins. **Camera/NVR auto-discovery is GAP-NOWHERE** (pack 11 WI-4 planned); every RTSP URL is
typed by hand today. Both are correctly PLANNED and neither is claimable as working.
