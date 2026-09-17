> **SUPERSEDED IN PART — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the cost claim that Cloud NAT ingress disappears "until public nodes land" — the
> decided end state reserves a fourth fixed public address for a manual Cloud NAT that stays, so that
> saving never arrives. The SD on-demand behaviour described here is unaffected.
> Kept as history. Do not re-derive cost figures from this document.

# Track A — SD on-demand: design

Date: 2026-07-29. Goal: stop uploading 16 always-on SD streams 24/7; run SD only while
something is watching, without changing behavior for any camera an operator wants
always-on.

Connector side is already built (worktree `E:\Quadbridge\Veyviz\connector_sd_on_demand`,
branch `sd_on_demand`, uncommitted): `StreamIntent.sd_enabled` gates the SD source and
sink (`media_topology.py:78-109`, reason `sd_not_requested`), the reconcile loop applies
SD transitions, `SD_ON_DEMAND` env defaults true (`config.py:751`), and in fanout mode a
missing sink kills the upstream camera pull (MediaMTX `sourceOnDemand`).

Hub already publishes `sdEnabled` on the retained policy topic
`tenants/{t}/agents/{a}/cameras/{c}/policy` — `services/mqtt-bridge/src/index.ts:1120`
defaults it true (`body.sdEnabled !== false`), payload at `:1134`. The shared renderers
already skip `sdEnabled:false` cameras for both the processor manifest and the per-camera
`sd_h264` transcoder job (`runtime-config-refresher/src/renderers.mjs:284,369` and the
shared `libs/runtime-config` equivalents) — so SD-off also stops that camera's cloud
transcode job. Signaling already tracks per-camera SD viewer leases with TTLs
(`services/signaling/src/live-control-service.ts:484-493`, `sdMaxTtlSec` default 180 s).

## Phase A0 — parity (zero behavior change)

1. Commit the connector branch; run its test suite (`tests/test_media_topology.py`,
   `test_app_policy.py`, …).
2. Verify every provisioned camera has a **retained** policy message on the broker.
   Topology's bootstrap writes `streamPolicy.sdEnabled: true` into camera documents
   (`day-one-topology-bootstrap.ts:252`), but a retained MQTT publish per camera is
   unproven. If any camera lacks one, add a one-shot backfill publisher through the
   existing `mqtt-bridge /bridge/stream-policy` path (stream-policy owner:
   `services/runtime-config-controller/src/stream-policy-owner.ts`).
3. Roll the connector with `SD_ON_DEMAND=true`. Behavior identical to today because every
   retained policy says `sdEnabled: true`.
4. Rollback: `SD_ON_DEMAND=false` (legacy always-on SD).

## Phase A1 — demand-driven SD

New small **SD demand controller** (lives with the stream-policy owner in
runtime-config-controller; no new service):

- Input: signaling's per-camera SD lease aggregate (0 ↔ N active leases).
- Transition to N>0: publish `sdEnabled: true` immediately (version-bumped, retained).
- Transition to 0: hold-down timer (default **10 min idle**), then publish
  `sdEnabled: false`.
- Operator override per camera: `sdMode: "always" | "on_demand"`, default **`always`**.
  The demand controller only manages cameras in `on_demand` mode; `always` cameras keep
  `sdEnabled: true` forever. This keeps the operator's durable intent separate from
  demand automation, and rollout is tenant-by-tenant, camera-by-camera.
- Additive policy/DTO fields only; `version` stays the single monotonic guard.

Consumers verified unaffected: recordings never reads live streams (zero `sd` references
in `services/recordings/src`); alert stills come from the edge AI, not cloud SD;
`sd_h264` transcode jobs stop with the camera via the shared renderers.

**Accepted UX cost:** first frame on a cold tile goes ~1 s → ~3–10 s (policy publish →
connector reconcile → ffmpeg start → camera session). Mitigations: the 10-min hold-down,
`always` mode for front-desk cameras, and the mqtt-bridge "Starting live view" state that
already exists.

## What this buys

- Edge upload bandwidth and camera load drop to demand-driven.
- Cloud NAT ingress drops until public nodes land (afterwards inbound is free — the
  remaining win is edge bandwidth, transcoder CPU, and the linear-scaling posture).
- Transcoder job count stops scaling with idle cameras — the "next cliff" in the cost
  plan §8.

## Verification

- Connector: unit suites + a two-camera bench test (lease open → SD starts; idle 10 min →
  SD stops; `always` camera never stops).
- Hub: stream-policy owner tests for the demand transitions + hold-down; contract check
  (`contracts:check`) for the additive fields; `deploy:config:test`.
- Live (train 3): KGF first — open Live tile ⇒ frames within 10 s; close all viewers ⇒
  connector logs `sd_forwarder_stopped` after hold-down; MediaMTX shows no SD publisher;
  reopen ⇒ recovers. Then Sparemate.

## Rollback

Per camera: `sdMode: always`. Per tenant: all cameras `always`. Per site:
`SD_ON_DEMAND=false` on the connector. All three are independent.
